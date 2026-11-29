// SPDX-License-Identifier: MIT
pragma solidity ^0.8.34;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {InternalLeanIMT, LeanIMTData} from "@zk-kit/lean-imt.sol/InternalLeanIMT.sol";
import {PoseidonT3} from "poseidon-solidity/PoseidonT3.sol";
import {PoseidonT4} from "poseidon-solidity/PoseidonT4.sol";
import {PoseidonT5} from "poseidon-solidity/PoseidonT5.sol";

/// @title ShieldedPool
/// @author Constance Beguier
/// @notice Pool of notes for a single ERC-20 token.
/// @dev A note (pk, amount, nonce) is identified by its commitment
///      cm = Poseidon(DS_CMT, pk, amount, nonce), where pk = Poseidon(DS_SK, sk) is the
///      owner's public key. Spending a note requires its secret key sk and reveals its
///      nullifier nf = Poseidon(DS_NF, cm, sk). A nullifier can only be revealed once,
///      which prevents spending a note twice.
///      Every commitment is inserted as a leaf of a Lean Incremental Merkle Tree (zk-kit
///      LeanIMT, Poseidon nodes), whose depth grows with the number of leaves. The tree
///      also rejects duplicate commitments. The contract keeps every root the tree has
///      had, so that a proof can refer to any of them.
///      The owner of a new note learns its amount and nonce from an encrypted note
///      (88 bytes, encrypted off-chain for the recipient) published in `NoteCreated`.
///      Its hash is a public input of the proof: once proofs are real, this will bind it
///      to the transaction. For now the proof is in clear and binds nothing.
///      Shields also take a proof: the depositor computes the commitment and proves it
///      is well formed. The depositor's address is a public input of that proof. Once
///      proofs are real, the recipient's public key and the nonce will stay hidden, and
///      nobody will be able to replay a pending shield from another address. For now
///      the proof is in clear, so neither holds yet.
///      Spending functions take the proof's public inputs and a "proof". For now, the
///      proof is a struct holding the private inputs in clear, and the contract checks
///      it by redoing the computations of the future circuit (`_verify...` functions).
///      WARNING: for now sk, amount and nonce are therefore revealed in the
///      transaction, so anyone who sees them (e.g. in the mempool) can spend all the
///      notes of that key. Real ZK proofs will remove this. For now, a spent note's
///      existence is still checked by looking it up in the tree; it will be checked
///      with a Merkle proof against a known root.
///
///      Supported tokens: standard ERC-20 tokens only (e.g. DAI, WETH). Not supported:
///      - fee-on-transfer tokens: rejected by `shield`, which checks the amount received;
///      - tokens that can enable a fee later (e.g. USDT) or whose balances change without
///        a transfer (rebasing tokens such as stETH): the pool could end up holding less
///        than the total amount of its notes, and the last notes could not be unshielded;
///      - tokens with transfer hooks (ERC-777).
contract ShieldedPool {
    using SafeERC20 for IERC20;
    using InternalLeanIMT for LeanIMTData;

    /// @notice A note, to create or to spend
    /// @param pk Public key of the owner
    /// @param amount Amount of the note (0 is allowed, except for a shield)
    /// @param nonce Random nonce, makes the commitment unique and hiding. For now the
    ///              proofs are in clear, so the nonces (and public keys) of a shield's
    ///              note and of a transfer's outputs are still visible in the transaction
    struct Note {
        uint256 pk;
        uint256 amount;
        uint256 nonce;
    }

    /// @notice Private inputs of a private transfer proof, in clear for now
    /// @param sk Secret key owning both input notes
    /// @param inputs The two notes to spend
    /// @param outputs The two notes to create
    struct PrivateTransferProof {
        uint256 sk;
        Note[2] inputs;
        Note[2] outputs;
    }

    /// @notice Private inputs of a shield proof, in clear for now
    /// @param pk Public key of the owner of the new note
    /// @param nonce Nonce of the new note
    struct ShieldProof {
        uint256 pk;
        uint256 nonce;
    }

    /// @notice Private inputs of an unshield proof, in clear for now
    /// @param sk Secret key owning the note
    /// @param note The note to spend
    struct UnshieldProof {
        uint256 sk;
        Note note;
    }

    /// @notice Largest allowed note amount (2^64 - 1)
    uint256 public constant MAX_AMOUNT = type(uint64).max;

    /// @notice Order of the BN254 scalar field: keys, nonces, commitments and
    ///         nullifiers must be smaller than this
    uint256 public constant FIELD_SIZE =
        21888242871839275222246405745257275088548364400416034343698204186575808495617;

    /// @notice Domain separation tag for deriving a public key from a secret key
    uint256 public constant DS_SK = 1;

    /// @notice Domain separation tag for note commitments
    uint256 public constant DS_CMT = 2;

    /// @notice Domain separation tag for nullifiers
    uint256 public constant DS_NF = 3;

    /// @notice Size in bytes of an encrypted note: ephemeral public key (32) + encrypted
    ///         amount and nonce (8 + 32) + authentication tag (16). All encrypted notes
    ///         have the same size, so that their size reveals nothing
    uint256 public constant ENCRYPTED_NOTE_SIZE = 88;

    /// @notice Largest depth the Merkle tree may reach. The circuits prove membership
    ///         for trees up to this depth, so the tree must never grow deeper: a note
    ///         beyond it could never be spent
    uint256 public constant MAX_TREE_DEPTH = 20;

    /// @notice Largest number of notes the Merkle tree may hold (2^MAX_TREE_DEPTH)
    uint256 public constant MAX_LEAVES = 1 << MAX_TREE_DEPTH;

    // Upper case as required by solhint for immutables, which Slither flags
    // slither-disable-start naming-convention
    /// @notice The only token accepted by this pool
    IERC20 public immutable TOKEN;
    // slither-disable-end naming-convention

    /// @notice Merkle tree of all note commitments (spent or not), in creation order
    LeanIMTData private _tree;

    /// @notice Every root the Merkle tree has ever had
    mapping(uint256 root => bool known) public knownRoots;

    /// @notice Nullifiers of the notes that have been spent
    mapping(uint256 nullifier => bool revealed) public nullifiers;

    /// @notice Emitted when a note is created
    /// @param commitment Commitment of the new note
    /// @param leafIndex Position of the commitment in the Merkle tree
    /// @param encryptedNote The note's amount and nonce, encrypted for its owner
    event NoteCreated(uint256 indexed commitment, uint256 leafIndex, bytes encryptedNote);

    /// @notice Emitted when a note is spent
    /// @param nullifier Nullifier of the spent note
    event NullifierRevealed(uint256 indexed nullifier);

    /// @notice Emitted when tokens enter the pool
    /// @param from Address the tokens come from
    /// @param amount Amount of tokens deposited
    event Shielded(address indexed from, uint256 amount);

    /// @notice Emitted when tokens leave the pool
    /// @param to Address receiving the tokens
    /// @param amount Amount of tokens withdrawn
    event Unshielded(address indexed to, uint256 amount);

    /// @notice The token or receiver address is the zero address
    error ZeroAddress();
    /// @notice The public key is 0 or not smaller than FIELD_SIZE
    error InvalidPublicKey();
    /// @notice The secret key is 0 or not smaller than FIELD_SIZE
    error InvalidSecretKey();
    /// @notice The nonce is not smaller than FIELD_SIZE
    error InvalidNonce();
    /// @notice The commitment is not smaller than FIELD_SIZE, or is 0 for a new note (the
    ///         Merkle tree does not accept a 0 leaf)
    error InvalidCommitment();
    /// @notice The nullifier is not smaller than FIELD_SIZE
    error InvalidNullifier();
    /// @notice The amount is greater than MAX_AMOUNT, or 0 for a shield
    error InvalidAmount();
    /// @notice The secret key does not match the note's public key
    error NotOwner();
    /// @notice No note has this commitment (wrong public key, amount or nonce)
    error UnknownNote();
    /// @notice The note has already been spent: its nullifier was already revealed
    error AlreadySpent();
    /// @notice The same note is used twice as an input
    error DuplicateInput();
    /// @notice A note with this commitment already exists
    error DuplicateCommitment();
    /// @notice The sum of the inputs is not equal to the sum of the outputs
    error UnbalancedTransfer();
    /// @notice The proof does not match the public inputs
    error InvalidProof();
    /// @notice A private transfer must create exactly two notes
    error InvalidOutputCount();
    /// @notice An encrypted note is not ENCRYPTED_NOTE_SIZE bytes long
    error InvalidEncryptedNote();
    /// @notice The Merkle tree cannot hold more notes (MAX_LEAVES reached)
    error TreeFull();
    /// @notice The pool did not receive exactly the shielded amount (e.g. fee-on-transfer token)
    error UnsupportedToken();

    /// @notice Creates a pool for `token`
    /// @param token The ERC-20 token accepted by the pool
    constructor(IERC20 token) {
        if (address(token) == address(0)) revert ZeroAddress();
        TOKEN = token;
    }

    /// @notice Deposits `amount` tokens and creates a note with commitment `commitment`
    /// @dev The caller must have approved the pool for `amount` tokens
    /// @param commitment Commitment of the new note (public input)
    /// @param amount Amount of tokens deposited, which is the note's amount (public input)
    /// @param encryptedNote The new note, encrypted for its owner. Its hash is a public
    ///        input of the proof
    /// @param proof Proof that the commitment is well formed (private inputs in clear for
    ///        now)
    function shield(
        uint256 commitment,
        uint256 amount,
        bytes calldata encryptedNote,
        ShieldProof calldata proof
    ) external {
        // 1. Checks on the public inputs
        if (amount == 0 || amount > MAX_AMOUNT) revert InvalidAmount();
        if (commitment == 0 || commitment > FIELD_SIZE - 1) revert InvalidCommitment();
        if (commitments(commitment)) revert DuplicateCommitment();
        if (_tree.size + 1 > MAX_LEAVES) revert TreeFull();
        if (encryptedNote.length != ENCRYPTED_NOTE_SIZE) revert InvalidEncryptedNote();

        // 2. Check the proof
        _verifyShield(commitment, amount, hashEncryptedNote(encryptedNote), msg.sender, proof);

        // 3. State changes
        uint256 leafIndex = _tree.size;
        _recordRoot(_tree._insert(commitment));
        emit NoteCreated(commitment, leafIndex, encryptedNote);

        // 4. Transfer, then check that the pool received exactly `amount`
        uint256 balanceBefore = TOKEN.balanceOf(address(this));
        TOKEN.safeTransferFrom(msg.sender, address(this), amount);
        // Compared with an addition, not a subtraction: if the balance went down,
        // `balanceAfter - balanceBefore` would underflow and revert with Panic(0x11)
        uint256 balanceAfter = TOKEN.balanceOf(address(this));
        if (balanceAfter != balanceBefore + amount) revert UnsupportedToken();

        // 5. Emit events
        emit Shielded(msg.sender, amount);
    }

    /// @notice Spends two notes owned by the same key and creates two new notes of the
    ///         same total amount
    /// @param inputNullifiers Nullifiers of the two notes to spend (public inputs)
    /// @param outputCommitments Commitments of the two notes to create (public inputs).
    ///        A dynamic array, so that both can be inserted in the tree at once
    /// @param encryptedNotes The two output notes, encrypted for their owners. Their hash
    ///        is a public input of the proof
    /// @param proof Proof that the transfer is valid (private inputs in clear for now)
    function privateTransfer(
        uint256[2] calldata inputNullifiers,
        uint256[] calldata outputCommitments,
        bytes[2] calldata encryptedNotes,
        PrivateTransferProof calldata proof
    ) external {
        // 1. Checks on the public inputs
        _checkInputNullifiers(inputNullifiers);
        _checkOutputCommitments(outputCommitments);
        for (uint256 i = 0; i < 2; ++i) {
            if (encryptedNotes[i].length != ENCRYPTED_NOTE_SIZE) revert InvalidEncryptedNote();
        }

        // 2. Check the proof
        _verifyPrivateTransfer(
            inputNullifiers,
            outputCommitments,
            hashEncryptedNotes(encryptedNotes[0], encryptedNotes[1]),
            proof
        );

        // 3. State changes
        for (uint256 i = 0; i < 2; ++i) {
            _revealNullifier(inputNullifiers[i]);
        }
        uint256 firstLeafIndex = _tree.size;
        _recordRoot(_tree._insertMany(outputCommitments));
        emit NoteCreated(outputCommitments[0], firstLeafIndex, encryptedNotes[0]);
        emit NoteCreated(outputCommitments[1], firstLeafIndex + 1, encryptedNotes[1]);
    }

    /// @notice Spends a note and sends its whole amount to `receiver`
    /// @param nullifier Nullifier of the note to spend (public input)
    /// @param receiver Address receiving the tokens (public input)
    /// @param amount Amount of the note, withdrawn entirely (public input)
    /// @param proof Proof that the unshield is valid (private inputs in clear for now)
    function unshield(
        uint256 nullifier,
        address receiver,
        uint256 amount,
        UnshieldProof calldata proof
    ) external {
        // 1. Checks on the public inputs (see _checkInputNullifiers for the range
        //    checks)
        if (receiver == address(0)) revert ZeroAddress();
        if (nullifier > FIELD_SIZE - 1) revert InvalidNullifier();
        if (amount > MAX_AMOUNT) revert InvalidAmount();
        if (nullifiers[nullifier]) revert AlreadySpent();

        // 2. Check the proof
        _verifyUnshield(nullifier, amount, proof);

        // 3. State changes
        _revealNullifier(nullifier);

        // 4. Transfer
        TOKEN.safeTransfer(receiver, amount);

        // 5. Emit events
        emit Unshielded(receiver, amount);
    }

    /// @notice Returns whether a note with this commitment was ever created (spent or not)
    /// @param commitment Commitment of the note
    /// @return True if the commitment is a leaf of the Merkle tree
    function commitments(uint256 commitment) public view returns (bool) {
        return _tree._has(commitment);
    }

    /// @notice Returns the current root of the Merkle tree (0 while it is empty)
    /// @return The root
    function currentRoot() external view returns (uint256) {
        return _tree._root();
    }

    /// @notice Returns the hash of a shield's encrypted note, as a field element:
    ///         keccak256(encryptedNote) mod FIELD_SIZE
    /// @dev Keccak is used because the circuit never recomputes it: once proofs are real,
    ///      being a public input of the proof will be enough to bind the encrypted note
    ///      to the shield
    /// @param encryptedNote Encrypted note of the new note, ENCRYPTED_NOTE_SIZE bytes
    /// @return The hash, smaller than FIELD_SIZE
    function hashEncryptedNote(bytes calldata encryptedNote) public pure returns (uint256) {
        if (encryptedNote.length != ENCRYPTED_NOTE_SIZE) revert InvalidEncryptedNote();
        return uint256(keccak256(encryptedNote)) % FIELD_SIZE;
    }

    /// @notice Returns the hash of a transfer's two encrypted notes, as a field element:
    ///         keccak256(encryptedNote0 || encryptedNote1) mod FIELD_SIZE
    /// @dev Keccak is used because the circuit never recomputes it: once proofs are real,
    ///      being a public input of the proof will be enough to bind the encrypted notes
    ///      to the transfer. Both notes must be ENCRYPTED_NOTE_SIZE bytes: the hash
    ///      concatenates them without their lengths, so without this check (a || x, y)
    ///      and (a, x || y) would have the same hash
    /// @param encryptedNote0 Encrypted note of the first output, ENCRYPTED_NOTE_SIZE bytes
    /// @param encryptedNote1 Encrypted note of the second output, ENCRYPTED_NOTE_SIZE bytes
    /// @return The hash, smaller than FIELD_SIZE
    function hashEncryptedNotes(
        bytes calldata encryptedNote0,
        bytes calldata encryptedNote1
    ) public pure returns (uint256) {
        if (
            encryptedNote0.length != ENCRYPTED_NOTE_SIZE ||
            encryptedNote1.length != ENCRYPTED_NOTE_SIZE
        ) revert InvalidEncryptedNote();
        return uint256(keccak256(bytes.concat(encryptedNote0, encryptedNote1))) % FIELD_SIZE;
    }

    /// @notice Returns the public key of a secret key: pk = Poseidon(DS_SK, sk)
    /// @param sk Secret key, must be non-zero and smaller than FIELD_SIZE
    /// @return The public key
    function derivePublicKey(uint256 sk) public pure returns (uint256) {
        _checkSecretKey(sk);
        return PoseidonT3.hash([DS_SK, sk]);
    }

    /// @notice Returns the nullifier of a note: nf = Poseidon(DS_NF, cm, sk)
    /// @dev Only the owner of the note, who knows sk, can compute it.
    ///      Poseidon reduces its inputs modulo FIELD_SIZE: without the commitment check,
    ///      cm and cm + FIELD_SIZE would give the same nullifier.
    /// @param commitment Commitment of the note, must be smaller than FIELD_SIZE
    /// @param sk Secret key owning the note, must be non-zero and smaller than FIELD_SIZE
    /// @return The nullifier
    function computeNullifier(uint256 commitment, uint256 sk) public pure returns (uint256) {
        if (commitment > FIELD_SIZE - 1) revert InvalidCommitment();
        _checkSecretKey(sk);
        return PoseidonT4.hash([DS_NF, commitment, sk]);
    }

    /// @notice Returns the commitment of a note: cm = Poseidon(DS_CMT, pk, amount, nonce)
    /// @dev Every field is checked first. Poseidon reduces its inputs modulo FIELD_SIZE,
    ///      so without these checks a note of amount a could be spent as a note of amount
    ///      a + FIELD_SIZE (same commitment), creating tokens out of nothing.
    /// @param pk Public key of the owner, must be non-zero and smaller than FIELD_SIZE
    /// @param amount Amount of the note, must be at most MAX_AMOUNT
    /// @param nonce Nonce of the note, must be smaller than FIELD_SIZE
    /// @return The commitment
    function computeCommitment(
        uint256 pk,
        uint256 amount,
        uint256 nonce
    ) public pure returns (uint256) {
        if (pk == 0 || pk > FIELD_SIZE - 1) revert InvalidPublicKey();
        if (amount > MAX_AMOUNT) revert InvalidAmount();
        if (nonce > FIELD_SIZE - 1) revert InvalidNonce();
        return PoseidonT5.hash([DS_CMT, pk, amount, nonce]);
    }

    /// @notice Reverts unless `sk` is a non-zero field element
    /// @param sk Secret key to check
    function _checkSecretKey(uint256 sk) private pure {
        // 0 is rejected because it is the typical value of an uninitialized key:
        // anyone can compute its public key and spend its notes.
        // Poseidon reduces its inputs modulo FIELD_SIZE: without the upper bound,
        // sk and sk + FIELD_SIZE would give the same public key and nullifiers
        if (sk == 0 || sk > FIELD_SIZE - 1) revert InvalidSecretKey();
    }

    /// @notice Checks the input nullifiers of a private transfer, independently of the proof
    /// @dev They must be field elements: a proof verifier may work modulo FIELD_SIZE,
    ///      so nf + FIELD_SIZE could pass as nf while not being found in the
    ///      `nullifiers` mapping, letting a note be spent twice
    /// @param inputNullifiers Nullifiers of the notes to spend
    function _checkInputNullifiers(uint256[2] calldata inputNullifiers) private view {
        for (uint256 i = 0; i < 2; ++i) {
            if (inputNullifiers[i] > FIELD_SIZE - 1) revert InvalidNullifier();
        }
        if (inputNullifiers[0] == inputNullifiers[1]) revert DuplicateInput();
        for (uint256 i = 0; i < 2; ++i) {
            if (nullifiers[inputNullifiers[i]]) revert AlreadySpent();
        }
    }

    /// @notice Checks the output commitments of a private transfer, independently of the
    ///         proof: exactly two, non-zero field elements, new, and room for them in
    ///         the tree
    /// @param outputCommitments Commitments of the notes to create
    function _checkOutputCommitments(uint256[] calldata outputCommitments) private view {
        if (outputCommitments.length != 2) revert InvalidOutputCount();
        if (_tree.size + 2 > MAX_LEAVES) revert TreeFull();
        for (uint256 i = 0; i < 2; ++i) {
            // 0 is rejected here rather than inside the tree library, which would
            // revert with its own undocumented error after the proof is checked
            uint256 commitment = outputCommitments[i];
            if (commitment == 0 || commitment > FIELD_SIZE - 1) revert InvalidCommitment();
        }
        if (outputCommitments[0] == outputCommitments[1]) revert DuplicateCommitment();
        for (uint256 i = 0; i < 2; ++i) {
            if (commitments(outputCommitments[i])) revert DuplicateCommitment();
        }
    }

    /// @notice Checks a private transfer proof: what the circuit will prove
    /// @dev The third parameter is a public input: the hash of the two encrypted notes.
    ///      The circuit does not use it, but a real proof binds it anyway, so that nobody
    ///      can swap the encrypted notes of a pending transfer. A proof in clear cannot
    ///      bind anything, so it is unnamed and unused here
    /// @param inputNullifiers Public inputs: nullifiers of the notes to spend
    /// @param outputCommitments Public inputs: commitments of the notes to create
    /// @param proof Private inputs, in clear for now
    function _verifyPrivateTransfer(
        uint256[2] calldata inputNullifiers,
        uint256[] calldata outputCommitments,
        uint256 /* encryptedNotesHash */,
        PrivateTransferProof calldata proof
    ) private view {
        for (uint256 i = 0; i < 2; ++i) {
            if (_spentNoteNullifier(proof.sk, proof.inputs[i]) != inputNullifiers[i]) {
                revert InvalidProof();
            }
            Note calldata output = proof.outputs[i];
            if (computeCommitment(output.pk, output.amount, output.nonce) != outputCommitments[i]) {
                revert InvalidProof();
            }
        }
        // Amounts are at most 2^64 - 1 (checked by computeCommitment): no overflow
        if (
            proof.inputs[0].amount + proof.inputs[1].amount !=
            proof.outputs[0].amount + proof.outputs[1].amount
        ) {
            revert UnbalancedTransfer();
        }
    }

    /// @notice Checks a shield proof: what the circuit will prove
    /// @dev The third and fourth parameters are public inputs: the hash of the encrypted
    ///      note and the depositor's address. The circuit does not use them, but a real
    ///      proof binds them anyway, so that nobody can replay a pending shield from
    ///      another address or with another encrypted note. A proof in clear cannot bind
    ///      anything, so they are unnamed and unused here
    /// @param commitment Public input: commitment of the new note
    /// @param amount Public input: amount deposited
    /// @param proof Private inputs, in clear for now
    function _verifyShield(
        uint256 commitment,
        uint256 amount,
        uint256 /* encryptedNoteHash */,
        address /* depositor */,
        ShieldProof calldata proof
    ) private pure {
        if (computeCommitment(proof.pk, amount, proof.nonce) != commitment) revert InvalidProof();
    }

    /// @notice Checks an unshield proof: what the circuit will prove
    /// @dev The receiver is also a public input: a real proof binds it, so that nobody
    ///      can replay the proof with another receiver. In clear it plays no role.
    /// @param nullifier Public input: nullifier of the note to spend
    /// @param amount Public input: amount withdrawn
    /// @param proof Private inputs, in clear for now
    function _verifyUnshield(
        uint256 nullifier,
        uint256 amount,
        UnshieldProof calldata proof
    ) private view {
        if (_spentNoteNullifier(proof.sk, proof.note) != nullifier) revert InvalidProof();
        if (proof.note.amount != amount) revert InvalidProof();
    }

    /// @notice Checks that `sk` owns `note` and that the note exists, then returns its
    ///         nullifier
    /// @dev The existence check stands for the Merkle membership proof, which the
    ///      circuit will check against a Merkle root
    /// @param sk Secret key of the spender
    /// @param note The note to spend
    /// @return The note's nullifier
    function _spentNoteNullifier(uint256 sk, Note calldata note) private view returns (uint256) {
        if (derivePublicKey(sk) != note.pk) revert NotOwner();
        uint256 commitment = computeCommitment(note.pk, note.amount, note.nonce);
        if (!commitments(commitment)) revert UnknownNote();
        return computeNullifier(commitment, sk);
    }

    /// @notice Records a new root of the Merkle tree
    /// @param root The new root
    function _recordRoot(uint256 root) private {
        knownRoots[root] = true;
    }

    /// @notice Marks a note as spent by revealing its nullifier
    /// @param nullifier Nullifier of the note
    function _revealNullifier(uint256 nullifier) private {
        nullifiers[nullifier] = true;
        emit NullifierRevealed(nullifier);
    }
}
