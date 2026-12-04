import { expect } from "chai";
import { network } from "hardhat";
import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/types";

import type {
  MockERC20,
  ShieldedPool,
} from "../types/ethers-contracts/index.js";
import type { SolidityProof } from "@zeth/sdk";

import {
  deployPool,
  proveShieldForPool,
  proveUnshieldForPool,
} from "./helpers.js";

const { ethers, networkHelpers } = await network.create();

const MAX_AMOUNT = 2n ** 64n - 1n;
const MAX_LEAVES = 2n ** 20n;
const FIELD_SIZE =
  21888242871839275222246405745257275088548364400416034343698204186575808495617n;

// Secret keys of Alice and Bob
const ALICE_SK = 111n;
const BOB_SK = 222n;

type Note = { pk: bigint; amount: bigint; nonce: bigint };

// Private inputs of the transfer proof (in clear for now)
type PrivateTransferProof = {
  sk: bigint;
  inputs: [Note, Note];
  outputs: [Note, Note];
};

// A Groth16 proof that is not a valid proof, for tests where the contract must
// reject the public inputs before verifying the proof
const INVALID_PROOF: SolidityProof = {
  a: [1n, 2n],
  b: [
    [3n, 4n],
    [5n, 6n],
  ],
  c: [7n, 8n],
};

// Placeholder for an encrypted note: 88 random bytes. The contract only checks
// the size and publishes the bytes; real encryption is done by the client
function randomEncryptedNote(): string {
  return ethers.hexlify(ethers.randomBytes(88));
}

describe("ShieldedPool", function () {
  let token: MockERC20;
  let pool: ShieldedPool;
  let alice: HardhatEthersSigner;
  let bob: HardhatEthersSigner;
  let carol: HardhatEthersSigner;
  let alicePk: bigint;
  let bobPk: bigint;

  // Before every test: a fresh token and pool, and 1000 tokens for Alice and
  // Bob, both of whom approve the pool
  beforeEach(async function () {
    [alice, bob, carol] = await ethers.getSigners();

    token = await ethers.deployContract("MockERC20");
    pool = await deployPool(ethers, await token.getAddress());

    for (const user of [alice, bob]) {
      await token.mint(user.address, 1000n);
      await token.connect(user).approve(await pool.getAddress(), 1000n);
    }

    alicePk = await pool.derivePublicKey(ALICE_SK);
    bobPk = await pool.derivePublicKey(BOB_SK);
  });

  // Commitment and nullifier of `note`, spent with `sk`
  async function commitmentOf(note: Note) {
    return pool.computeCommitment(note.pk, note.amount, note.nonce);
  }
  async function nullifierOf(note: Note, sk: bigint) {
    return pool.computeNullifier(await commitmentOf(note), sk);
  }

  // Shields `note` from `from` (Alice by default). The public inputs
  // (commitment and amount) are computed from this valid note, as an honest
  // client would. By default the proof is a valid Groth16 proof for these
  // public inputs; a test can send another `proof` to check that the contract
  // rejects it.
  async function shield(
    note: Note,
    from = alice,
    proof?: SolidityProof,
    encryptedNote = randomEncryptedNote(),
  ) {
    proof ??= await proveShieldForPool(note, encryptedNote, from.address);
    return pool
      .connect(from)
      .shield(await commitmentOf(note), note.amount, encryptedNote, proof);
  }

  // Spends `inputs` with Alice's secret key (unless `sk` is given) and
  // creates `outputs`. The public inputs (nullifiers and output commitments)
  // are computed from these valid values, as an honest client would. By
  // default the proof uses the same values; a test can send another `proof`
  // to check that the contract rejects it.
  async function transfer(
    inputs: [Note, Note],
    outputs: [Note, Note],
    sk = ALICE_SK,
    proof: PrivateTransferProof = { sk, inputs, outputs },
    encryptedNotes: [string, string] = [
      randomEncryptedNote(),
      randomEncryptedNote(),
    ],
  ) {
    const inputNullifiers: [bigint, bigint] = [
      await nullifierOf(inputs[0], sk),
      await nullifierOf(inputs[1], sk),
    ];
    const outputCommitments: [bigint, bigint] = [
      await commitmentOf(outputs[0]),
      await commitmentOf(outputs[1]),
    ];
    return pool.privateTransfer(
      inputNullifiers,
      outputCommitments,
      encryptedNotes,
      proof,
    );
  }

  describe("deployment", function () {
    it("Should store the token and verifier addresses", async function () {
      expect(await pool.TOKEN()).to.equal(await token.getAddress());
      expect(await pool.SHIELD_VERIFIER()).to.not.equal(ethers.ZeroAddress);
      expect(await pool.UNSHIELD_VERIFIER()).to.not.equal(ethers.ZeroAddress);
      expect(await pool.UNSHIELD_VERIFIER()).to.not.equal(
        await pool.SHIELD_VERIFIER(),
      );
    });

    it("Should revert if the token is the zero address", async function () {
      await expect(
        deployPool(ethers, ethers.ZeroAddress),
      ).to.be.revertedWithCustomError(pool, "ZeroAddress");
    });

    for (const verifier of ["shieldVerifier", "unshieldVerifier"]) {
      it(`Should revert if the ${verifier} is the zero address`, async function () {
        await expect(
          deployPool(ethers, await token.getAddress(), {
            [verifier]: ethers.ZeroAddress,
          }),
        ).to.be.revertedWithCustomError(pool, "ZeroAddress");
      });
    }
  });

  describe("keys and nullifiers", function () {
    it("Should give different public keys to different secret keys", async function () {
      expect(alicePk).to.not.equal(bobPk);
    });

    it("Should revert if the secret key is 0", async function () {
      await expect(pool.derivePublicKey(0n)).to.be.revertedWithCustomError(
        pool,
        "InvalidSecretKey",
      );
    });

    it("Should revert if the secret key is not smaller than the field size", async function () {
      await expect(
        pool.derivePublicKey(FIELD_SIZE),
      ).to.be.revertedWithCustomError(pool, "InvalidSecretKey");
    });

    it("Should give a nullifier different from the commitment", async function () {
      const note = { pk: alicePk, amount: 100n, nonce: 1n };

      expect(await nullifierOf(note, ALICE_SK)).to.not.equal(
        await commitmentOf(note),
      );
    });

    it("Should give different nullifiers to different notes", async function () {
      expect(
        await nullifierOf({ pk: alicePk, amount: 100n, nonce: 1n }, ALICE_SK),
      ).to.not.equal(
        await nullifierOf({ pk: alicePk, amount: 100n, nonce: 2n }, ALICE_SK),
      );
    });

    it("Should revert if the nullifier's secret key is 0", async function () {
      const commitment = await commitmentOf({
        pk: alicePk,
        amount: 100n,
        nonce: 1n,
      });

      await expect(
        pool.computeNullifier(commitment, 0n),
      ).to.be.revertedWithCustomError(pool, "InvalidSecretKey");
    });

    it("Should revert if the nullifier's secret key is not smaller than the field size", async function () {
      const commitment = await commitmentOf({
        pk: alicePk,
        amount: 100n,
        nonce: 1n,
      });

      await expect(
        pool.computeNullifier(commitment, FIELD_SIZE),
      ).to.be.revertedWithCustomError(pool, "InvalidSecretKey");
    });

    it("Should revert if the commitment is not smaller than the field size", async function () {
      // cm + FIELD_SIZE would give the same nullifier as cm
      const commitment = await commitmentOf({
        pk: alicePk,
        amount: 100n,
        nonce: 1n,
      });

      await expect(
        pool.computeNullifier(commitment + FIELD_SIZE, ALICE_SK),
      ).to.be.revertedWithCustomError(pool, "InvalidCommitment");
    });
  });

  describe("shield", function () {
    it("Should create a note, move the tokens and emit events", async function () {
      const note = { pk: bobPk, amount: 100n, nonce: 1n };
      const commitment = await commitmentOf(note);
      const encryptedNote = randomEncryptedNote();

      const tx = shield(note, alice, undefined, encryptedNote);

      await expect(tx)
        .to.emit(pool, "NoteCreated")
        .withArgs(commitment, 0n, encryptedNote)
        .and.to.emit(pool, "Shielded")
        .withArgs(alice.address, 100n);
      await expect(tx).to.changeTokenBalances(
        ethers,
        token,
        [alice, pool],
        [-100n, 100n],
      );

      expect(await pool.commitments(commitment)).to.equal(true);
      expect(await pool.nullifiers(await nullifierOf(note, BOB_SK))).to.equal(
        false,
      );
    });

    it("Should revert if the same note is shielded twice", async function () {
      const note = { pk: alicePk, amount: 100n, nonce: 1n };
      await shield(note);

      await expect(shield(note)).to.be.revertedWithCustomError(
        pool,
        "DuplicateCommitment",
      );
    });

    it("Should revert if the amount is 0", async function () {
      // The SDK refuses to prove a shield of 0: the contract checks it first
      await expect(
        shield({ pk: alicePk, amount: 0n, nonce: 1n }, alice, INVALID_PROOF),
      ).to.be.revertedWithCustomError(pool, "InvalidAmount");
    });

    it("Should revert if the amount is greater than 2^64 - 1", async function () {
      // The public amount is checked before the proof
      const note = { pk: alicePk, amount: 100n, nonce: 1n };

      await expect(
        pool.shield(
          await commitmentOf(note),
          MAX_AMOUNT + 1n,
          randomEncryptedNote(),
          INVALID_PROOF,
        ),
      ).to.be.revertedWithCustomError(pool, "InvalidAmount");
    });

    it("Should revert if the commitment is 0", async function () {
      await expect(
        pool.shield(0n, 100n, randomEncryptedNote(), INVALID_PROOF),
      ).to.be.revertedWithCustomError(pool, "InvalidCommitment");
    });

    it("Should revert if the commitment is not smaller than the field size", async function () {
      // The verifier would reduce it modulo the field size: the contract must
      // reject it first, otherwise the same note could be shielded twice
      const note = { pk: alicePk, amount: 100n, nonce: 1n };
      const encryptedNote = randomEncryptedNote();

      await expect(
        pool.shield(
          (await commitmentOf(note)) + FIELD_SIZE,
          100n,
          encryptedNote,
          await proveShieldForPool(note, encryptedNote, alice.address),
        ),
      ).to.be.revertedWithCustomError(pool, "InvalidCommitment");
    });

    for (const size of [0, 87, 89]) {
      it(`Should revert if the encrypted note is ${size} bytes long`, async function () {
        await expect(
          shield(
            { pk: alicePk, amount: 100n, nonce: 1n },
            alice,
            INVALID_PROOF,
            ethers.hexlify(ethers.randomBytes(size)),
          ),
        ).to.be.revertedWithCustomError(pool, "InvalidEncryptedNote");
      });
    }

    it("Should reject an invalid proof", async function () {
      await expect(
        shield({ pk: alicePk, amount: 100n, nonce: 1n }, alice, INVALID_PROOF),
      ).to.be.revertedWithCustomError(pool, "InvalidProof");
    });

    it("Should reject a proof of another note", async function () {
      const note = { pk: alicePk, amount: 100n, nonce: 1n };
      const encryptedNote = randomEncryptedNote();
      const otherNoteProof = await proveShieldForPool(
        { ...note, nonce: 2n },
        encryptedNote,
        alice.address,
      );

      await expect(
        shield(note, alice, otherNoteProof, encryptedNote),
      ).to.be.revertedWithCustomError(pool, "InvalidProof");
    });

    it("Should revert if the public amount is not the note's amount", async function () {
      const note = { pk: alicePk, amount: 100n, nonce: 1n };
      const encryptedNote = randomEncryptedNote();

      await expect(
        pool.shield(
          await commitmentOf(note),
          50n,
          encryptedNote,
          await proveShieldForPool(note, encryptedNote, alice.address),
        ),
      ).to.be.revertedWithCustomError(pool, "InvalidProof");
    });

    it("Should reject a pending shield replayed from another address", async function () {
      // Bob copies Alice's pending transaction: the depositor is a public input
      // of the proof
      const note = { pk: alicePk, amount: 100n, nonce: 1n };
      const encryptedNote = randomEncryptedNote();
      const aliceProof = await proveShieldForPool(
        note,
        encryptedNote,
        alice.address,
      );

      await expect(
        shield(note, bob, aliceProof, encryptedNote),
      ).to.be.revertedWithCustomError(pool, "InvalidProof");
    });

    it("Should reject a pending shield replayed with another encrypted note", async function () {
      // The hash of the encrypted note is a public input of the proof
      const note = { pk: alicePk, amount: 100n, nonce: 1n };
      const proof = await proveShieldForPool(
        note,
        randomEncryptedNote(),
        alice.address,
      );

      await expect(
        shield(note, alice, proof, randomEncryptedNote()),
      ).to.be.revertedWithCustomError(pool, "InvalidProof");
    });

    it("Should reject an existing commitment whatever the proof", async function () {
      const note = { pk: alicePk, amount: 100n, nonce: 1n };
      await shield(note);

      await expect(
        shield(note, alice, INVALID_PROOF),
      ).to.be.revertedWithCustomError(pool, "DuplicateCommitment");
    });

    it("Should revert without enough allowance", async function () {
      // Alice has 2000 tokens but only approved 1000: the allowance is the
      // only thing that is missing
      await token.mint(alice.address, 1000n);

      await expect(
        shield({ pk: alicePk, amount: 1001n, nonce: 1n }),
      ).to.be.revertedWithCustomError(token, "ERC20InsufficientAllowance");
    });

    it("Should reject a fee-on-transfer token", async function () {
      const feeToken = await ethers.deployContract("FeeOnTransferERC20");
      const feePool = await deployPool(ethers, await feeToken.getAddress());
      await feeToken.mint(alice.address, 1000n);
      await feeToken.approve(await feePool.getAddress(), 1000n);
      const note = { pk: alicePk, amount: 100n, nonce: 1n };
      const encryptedNote = randomEncryptedNote();

      await expect(
        feePool.shield(
          await commitmentOf(note),
          100n,
          encryptedNote,
          await proveShieldForPool(note, encryptedNote, alice.address),
        ),
      ).to.be.revertedWithCustomError(feePool, "UnsupportedToken");
    });
  });

  describe("encrypted notes", function () {
    it("Should reject a shield's encrypted note of the wrong size when hashing it", async function () {
      await expect(
        pool.hashEncryptedNote(ethers.hexlify(ethers.randomBytes(87))),
      ).to.be.revertedWithCustomError(pool, "InvalidEncryptedNote");
    });

    it("Should reject a transfer's encrypted notes of the wrong size when hashing them", async function () {
      // Without the size check, (a || x, y) and (a, x || y) would have the same hash
      const bytes = ethers.randomBytes(176);
      await expect(
        pool.hashEncryptedNotes(
          ethers.hexlify(bytes.slice(0, 89)),
          ethers.hexlify(bytes.slice(89)),
        ),
      ).to.be.revertedWithCustomError(pool, "InvalidEncryptedNote");
    });
  });

  describe("Merkle tree", function () {
    // The tree size is the first field of the first state variable of the pool
    // (the LeanIMT data), so it is stored at slot 0. Tests write it directly to
    // simulate a full tree: inserting a million notes would take far too long.
    // WARNING: this only changes the size, not the depth or the nodes of the
    // tree. Only use it in tests that revert before any insertion: an actual
    // insertion would run on an inconsistent tree.
    async function setTreeSize(size: bigint) {
      await networkHelpers.setStorageAt(await pool.getAddress(), 0n, size);
    }

    it("Should start with an empty tree", async function () {
      expect(await pool.currentRoot()).to.equal(0n);
    });

    it("Should insert notes at consecutive leaf indexes and record every root", async function () {
      const notes = [
        { pk: alicePk, amount: 10n, nonce: 1n },
        { pk: alicePk, amount: 20n, nonce: 2n },
      ];
      const roots: bigint[] = [];

      for (const [index, note] of notes.entries()) {
        const encryptedNote = randomEncryptedNote();
        await expect(shield(note, alice, undefined, encryptedNote))
          .to.emit(pool, "NoteCreated")
          .withArgs(await commitmentOf(note), BigInt(index), encryptedNote);
        roots.push(await pool.currentRoot());
      }

      expect(roots[0]).to.not.equal(0n);
      expect(roots[1]).to.not.equal(roots[0]);
      for (const root of roots) {
        expect(await pool.knownRoots(root)).to.equal(true);
      }
    });

    it("Should not know a root the tree never had", async function () {
      await shield({ pk: alicePk, amount: 10n, nonce: 1n });

      expect(await pool.knownRoots(123n)).to.equal(false);
    });

    it("Should reject a shield when the tree is full", async function () {
      await setTreeSize(MAX_LEAVES);

      await expect(
        shield({ pk: alicePk, amount: 10n, nonce: 1n }),
      ).to.be.revertedWithCustomError(pool, "TreeFull");
    });

    it("Should reject a private transfer without room for two notes", async function () {
      const aliceNotes: [Note, Note] = [
        { pk: alicePk, amount: 60n, nonce: 1n },
        { pk: alicePk, amount: 40n, nonce: 2n },
      ];
      for (const note of aliceNotes) {
        await shield(note);
      }
      // Only one free leaf left
      await setTreeSize(MAX_LEAVES - 1n);

      await expect(
        transfer(aliceNotes, [
          { pk: bobPk, amount: 100n, nonce: 3n },
          { pk: bobPk, amount: 0n, nonce: 4n },
        ]),
      ).to.be.revertedWithCustomError(pool, "TreeFull");
    });
  });

  describe("privateTransfer", function () {
    // Alice owns two notes: 60 tokens (nonce 1) and 40 tokens (nonce 2)
    let aliceNotes: [Note, Note];

    beforeEach(async function () {
      aliceNotes = [
        { pk: alicePk, amount: 60n, nonce: 1n },
        { pk: alicePk, amount: 40n, nonce: 2n },
      ];
      for (const note of aliceNotes) {
        await shield(note);
      }
    });

    it("Should spend the inputs, create the outputs and emit events", async function () {
      const outputs: [Note, Note] = [
        { pk: bobPk, amount: 70n, nonce: 3n },
        { pk: alicePk, amount: 30n, nonce: 4n },
      ];
      const inputNullifiers = [
        await nullifierOf(aliceNotes[0], ALICE_SK),
        await nullifierOf(aliceNotes[1], ALICE_SK),
      ];
      const outputCommitments = [
        await commitmentOf(outputs[0]),
        await commitmentOf(outputs[1]),
      ];

      const rootBefore = await pool.currentRoot();
      const encryptedNotes: [string, string] = [
        randomEncryptedNote(),
        randomEncryptedNote(),
      ];

      const tx = transfer(
        aliceNotes,
        outputs,
        ALICE_SK,
        undefined,
        encryptedNotes,
      );

      // Alice's notes are leaves 0 and 1: the outputs are leaves 2 and 3
      await expect(tx)
        .to.emit(pool, "NullifierRevealed")
        .withArgs(inputNullifiers[0])
        .and.to.emit(pool, "NullifierRevealed")
        .withArgs(inputNullifiers[1])
        .and.to.emit(pool, "NoteCreated")
        .withArgs(outputCommitments[0], 2n, encryptedNotes[0])
        .and.to.emit(pool, "NoteCreated")
        .withArgs(outputCommitments[1], 3n, encryptedNotes[1]);
      // A private transfer never moves tokens
      await expect(tx).to.changeTokenBalances(
        ethers,
        token,
        [alice, bob, pool],
        [0n, 0n, 0n],
      );

      for (const nullifier of inputNullifiers) {
        expect(await pool.nullifiers(nullifier)).to.equal(true);
      }
      for (const commitment of outputCommitments) {
        expect(await pool.commitments(commitment)).to.equal(true);
      }
      // The tree has a new root, which is recorded; the old one stays known
      const rootAfter = await pool.currentRoot();
      expect(rootAfter).to.not.equal(rootBefore);
      expect(await pool.knownRoots(rootAfter)).to.equal(true);
      expect(await pool.knownRoots(rootBefore)).to.equal(true);
      // The new notes are not spent: their nullifiers are not revealed
      expect(
        await pool.nullifiers(await nullifierOf(outputs[0], BOB_SK)),
      ).to.equal(false);
      expect(
        await pool.nullifiers(await nullifierOf(outputs[1], ALICE_SK)),
      ).to.equal(false);
    });

    it("Should allow an output of amount 0", async function () {
      const zero = { pk: alicePk, amount: 0n, nonce: 4n };

      await transfer(aliceNotes, [
        { pk: bobPk, amount: 100n, nonce: 3n },
        zero,
      ]);

      expect(await pool.commitments(await commitmentOf(zero))).to.equal(true);
    });

    it("Should revert if the same note is used twice", async function () {
      await expect(
        transfer(
          [aliceNotes[0], aliceNotes[0]],
          [
            { pk: bobPk, amount: 60n, nonce: 3n },
            { pk: bobPk, amount: 60n, nonce: 4n },
          ],
        ),
      ).to.be.revertedWithCustomError(pool, "DuplicateInput");
    });

    it("Should revert with DuplicateInput when the same spent note is used twice", async function () {
      await transfer(aliceNotes, [
        { pk: alicePk, amount: 100n, nonce: 3n },
        { pk: alicePk, amount: 0n, nonce: 4n },
      ]);

      await expect(
        transfer(
          [aliceNotes[0], aliceNotes[0]],
          [
            { pk: bobPk, amount: 120n, nonce: 5n },
            { pk: bobPk, amount: 0n, nonce: 6n },
          ],
        ),
      ).to.be.revertedWithCustomError(pool, "DuplicateInput");
    });

    it("Should revert if the secret key does not own an input", async function () {
      await expect(
        transfer(
          aliceNotes,
          [
            { pk: bobPk, amount: 100n, nonce: 3n },
            { pk: bobPk, amount: 0n, nonce: 4n },
          ],
          BOB_SK,
        ),
      ).to.be.revertedWithCustomError(pool, "NotOwner");
    });

    it("Should revert if the secret key owns the first input but not the second", async function () {
      const bobNote = { pk: bobPk, amount: 40n, nonce: 5n };
      await shield(bobNote, bob);

      await expect(
        transfer(
          [aliceNotes[0], bobNote],
          [
            { pk: alicePk, amount: 100n, nonce: 3n },
            { pk: alicePk, amount: 0n, nonce: 4n },
          ],
        ),
      ).to.be.revertedWithCustomError(pool, "NotOwner");
    });

    it("Should revert if an input does not exist", async function () {
      // Alice has no note of 60 tokens with nonce 99
      await expect(
        transfer(
          [{ pk: alicePk, amount: 60n, nonce: 99n }, aliceNotes[1]],
          [
            { pk: bobPk, amount: 100n, nonce: 3n },
            { pk: bobPk, amount: 0n, nonce: 4n },
          ],
        ),
      ).to.be.revertedWithCustomError(pool, "UnknownNote");
    });

    it("Should revert if an input is already spent", async function () {
      const change = { pk: alicePk, amount: 100n, nonce: 3n };
      await transfer(aliceNotes, [
        change,
        { pk: alicePk, amount: 0n, nonce: 4n },
      ]);

      await expect(
        transfer(
          [aliceNotes[0], change],
          [
            { pk: bobPk, amount: 160n, nonce: 5n },
            { pk: bobPk, amount: 0n, nonce: 6n },
          ],
        ),
      ).to.be.revertedWithCustomError(pool, "AlreadySpent");
    });

    it("Should revert if inputs and outputs are not balanced", async function () {
      await expect(
        transfer(aliceNotes, [
          { pk: bobPk, amount: 100n, nonce: 3n },
          { pk: bobPk, amount: 1n, nonce: 4n },
        ]),
      ).to.be.revertedWithCustomError(pool, "UnbalancedTransfer");
    });

    it("Should revert if an input amount is not a valid amount", async function () {
      // The public inputs are valid; only the proof's input amount is shifted
      // by FIELD_SIZE. 60 + FIELD_SIZE has the same commitment as 60 (Poseidon
      // works modulo FIELD_SIZE), so the amount check of the proof must reject
      // it. The dangerous case is unshield, tested below
      const outputs: [Note, Note] = [
        { pk: bobPk, amount: 100n, nonce: 3n },
        { pk: bobPk, amount: 0n, nonce: 4n },
      ];
      await expect(
        transfer(aliceNotes, outputs, ALICE_SK, {
          sk: ALICE_SK,
          inputs: [
            { ...aliceNotes[0], amount: 60n + FIELD_SIZE },
            aliceNotes[1],
          ],
          outputs,
        }),
      ).to.be.revertedWithCustomError(pool, "InvalidAmount");
    });

    it("Should revert if an input nonce is not smaller than the field size", async function () {
      // 1 + FIELD_SIZE has the same commitment as 1 (Poseidon works modulo FIELD_SIZE)
      const outputs: [Note, Note] = [
        { pk: bobPk, amount: 100n, nonce: 3n },
        { pk: bobPk, amount: 0n, nonce: 4n },
      ];
      await expect(
        transfer(aliceNotes, outputs, ALICE_SK, {
          sk: ALICE_SK,
          inputs: [{ ...aliceNotes[0], nonce: 1n + FIELD_SIZE }, aliceNotes[1]],
          outputs,
        }),
      ).to.be.revertedWithCustomError(pool, "InvalidNonce");
    });

    it("Should revert if the secret key is not smaller than the field size", async function () {
      const outputs: [Note, Note] = [
        { pk: bobPk, amount: 100n, nonce: 3n },
        { pk: bobPk, amount: 0n, nonce: 4n },
      ];
      await expect(
        transfer(aliceNotes, outputs, ALICE_SK, {
          sk: FIELD_SIZE,
          inputs: aliceNotes,
          outputs,
        }),
      ).to.be.revertedWithCustomError(pool, "InvalidSecretKey");
    });

    it("Should revert if an output amount is greater than 2^64 - 1", async function () {
      const outputs: [Note, Note] = [
        { pk: bobPk, amount: 100n, nonce: 3n },
        { pk: bobPk, amount: 0n, nonce: 4n },
      ];
      await expect(
        transfer(aliceNotes, outputs, ALICE_SK, {
          sk: ALICE_SK,
          inputs: aliceNotes,
          outputs: [{ ...outputs[0], amount: MAX_AMOUNT + 1n }, outputs[1]],
        }),
      ).to.be.revertedWithCustomError(pool, "InvalidAmount");
    });

    it("Should revert if an output public key is 0", async function () {
      const outputs: [Note, Note] = [
        { pk: bobPk, amount: 100n, nonce: 3n },
        { pk: bobPk, amount: 0n, nonce: 4n },
      ];
      await expect(
        transfer(aliceNotes, outputs, ALICE_SK, {
          sk: ALICE_SK,
          inputs: aliceNotes,
          outputs: [{ ...outputs[0], pk: 0n }, outputs[1]],
        }),
      ).to.be.revertedWithCustomError(pool, "InvalidPublicKey");
    });

    it("Should revert if an output public key is not smaller than the field size", async function () {
      const outputs: [Note, Note] = [
        { pk: bobPk, amount: 100n, nonce: 3n },
        { pk: bobPk, amount: 0n, nonce: 4n },
      ];
      await expect(
        transfer(aliceNotes, outputs, ALICE_SK, {
          sk: ALICE_SK,
          inputs: aliceNotes,
          outputs: [{ ...outputs[0], pk: FIELD_SIZE }, outputs[1]],
        }),
      ).to.be.revertedWithCustomError(pool, "InvalidPublicKey");
    });

    it("Should revert if an output nonce is not smaller than the field size", async function () {
      const outputs: [Note, Note] = [
        { pk: bobPk, amount: 100n, nonce: 3n },
        { pk: bobPk, amount: 0n, nonce: 4n },
      ];
      await expect(
        transfer(aliceNotes, outputs, ALICE_SK, {
          sk: ALICE_SK,
          inputs: aliceNotes,
          outputs: [{ ...outputs[0], nonce: FIELD_SIZE }, outputs[1]],
        }),
      ).to.be.revertedWithCustomError(pool, "InvalidNonce");
    });

    it("Should revert if a public nullifier does not match the proof", async function () {
      const outputs: [Note, Note] = [
        { pk: bobPk, amount: 100n, nonce: 3n },
        { pk: bobPk, amount: 0n, nonce: 4n },
      ];
      const proof = { sk: ALICE_SK, inputs: aliceNotes, outputs };

      await expect(
        pool.privateTransfer(
          [await nullifierOf(aliceNotes[0], ALICE_SK), 123n],
          [await commitmentOf(outputs[0]), await commitmentOf(outputs[1])],
          [randomEncryptedNote(), randomEncryptedNote()],
          proof,
        ),
      ).to.be.revertedWithCustomError(pool, "InvalidProof");
    });

    it("Should revert if a public output commitment does not match the proof", async function () {
      const outputs: [Note, Note] = [
        { pk: bobPk, amount: 100n, nonce: 3n },
        { pk: bobPk, amount: 0n, nonce: 4n },
      ];
      const proof = { sk: ALICE_SK, inputs: aliceNotes, outputs };

      await expect(
        pool.privateTransfer(
          [
            await nullifierOf(aliceNotes[0], ALICE_SK),
            await nullifierOf(aliceNotes[1], ALICE_SK),
          ],
          [await commitmentOf(outputs[0]), 123n],
          [randomEncryptedNote(), randomEncryptedNote()],
          proof,
        ),
      ).to.be.revertedWithCustomError(pool, "InvalidProof");
    });

    it("Should revert if the two outputs are the same note", async function () {
      const output = { pk: bobPk, amount: 50n, nonce: 3n };

      await expect(
        transfer(aliceNotes, [output, output]),
      ).to.be.revertedWithCustomError(pool, "DuplicateCommitment");
    });

    it("Should revert if an output is one of the inputs", async function () {
      // The output is a note being spent: its commitment already exists
      await expect(
        transfer(aliceNotes, [
          aliceNotes[0],
          { pk: alicePk, amount: 40n, nonce: 3n },
        ]),
      ).to.be.revertedWithCustomError(pool, "DuplicateCommitment");
    });

    it("Should revert if an output is a note spent in an earlier transaction", async function () {
      // Spends Alice's two notes, creating notes of 100 and 0
      const change: [Note, Note] = [
        { pk: alicePk, amount: 100n, nonce: 3n },
        { pk: alicePk, amount: 0n, nonce: 4n },
      ];
      await transfer(aliceNotes, change);

      // aliceNotes[0] is spent, but its commitment still exists: it can never
      // be created again
      await expect(
        transfer(change, [
          aliceNotes[0],
          { pk: alicePk, amount: 40n, nonce: 5n },
        ]),
      ).to.be.revertedWithCustomError(pool, "DuplicateCommitment");
    });
  });

  describe("privateTransfer: public input checks do not depend on the proof", function () {
    // With real ZK proofs, the contract alone prevents double spending, by
    // checking the public inputs. These tests send a proof that would fail
    // (Bob's key cannot spend Alice's notes) to show that the public input
    // checks reject the transaction before the proof is even looked at.
    let aliceNotes: [Note, Note];
    let badProof: PrivateTransferProof;
    let validNullifiers: [bigint, bigint];
    let newCommitments: [bigint, bigint];

    beforeEach(async function () {
      aliceNotes = [
        { pk: alicePk, amount: 60n, nonce: 1n },
        { pk: alicePk, amount: 40n, nonce: 2n },
      ];
      for (const note of aliceNotes) {
        await shield(note);
      }
      badProof = { sk: BOB_SK, inputs: aliceNotes, outputs: aliceNotes };
      validNullifiers = [
        await nullifierOf(aliceNotes[0], ALICE_SK),
        await nullifierOf(aliceNotes[1], ALICE_SK),
      ];
      newCommitments = [
        await commitmentOf({ pk: bobPk, amount: 100n, nonce: 3n }),
        await commitmentOf({ pk: bobPk, amount: 0n, nonce: 4n }),
      ];
    });

    for (const index of [0, 1]) {
      it(`Should reject encrypted note ${index} of the wrong size whatever the proof`, async function () {
        const encryptedNotes: [string, string] = [
          randomEncryptedNote(),
          randomEncryptedNote(),
        ];
        encryptedNotes[index] = ethers.hexlify(ethers.randomBytes(89));

        await expect(
          pool.privateTransfer(
            validNullifiers,
            newCommitments,
            encryptedNotes,
            badProof,
          ),
        ).to.be.revertedWithCustomError(pool, "InvalidEncryptedNote");
      });
    }

    it("Should reject more than two output commitments whatever the proof", async function () {
      await expect(
        pool.privateTransfer(
          validNullifiers,
          [...newCommitments, 123n],
          [randomEncryptedNote(), randomEncryptedNote()],
          badProof,
        ),
      ).to.be.revertedWithCustomError(pool, "InvalidOutputCount");
    });

    it("Should reject fewer than two output commitments whatever the proof", async function () {
      await expect(
        pool.privateTransfer(
          validNullifiers,
          [newCommitments[0]],
          [randomEncryptedNote(), randomEncryptedNote()],
          badProof,
        ),
      ).to.be.revertedWithCustomError(pool, "InvalidOutputCount");
    });

    it("Should reject a duplicated nullifier whatever the proof", async function () {
      await expect(
        pool.privateTransfer(
          [validNullifiers[0], validNullifiers[0]],
          newCommitments,
          [randomEncryptedNote(), randomEncryptedNote()],
          badProof,
        ),
      ).to.be.revertedWithCustomError(pool, "DuplicateInput");
    });

    it("Should reject an already revealed nullifier whatever the proof", async function () {
      await transfer(aliceNotes, [
        { pk: alicePk, amount: 100n, nonce: 5n },
        { pk: alicePk, amount: 0n, nonce: 6n },
      ]);

      await expect(
        pool.privateTransfer(
          validNullifiers,
          newCommitments,
          [randomEncryptedNote(), randomEncryptedNote()],
          badProof,
        ),
      ).to.be.revertedWithCustomError(pool, "AlreadySpent");
    });

    it("Should reject two identical output commitments whatever the proof", async function () {
      await expect(
        pool.privateTransfer(
          validNullifiers,
          [newCommitments[0], newCommitments[0]],
          [randomEncryptedNote(), randomEncryptedNote()],
          badProof,
        ),
      ).to.be.revertedWithCustomError(pool, "DuplicateCommitment");
    });

    it("Should reject a nullifier that is not a field element whatever the proof", async function () {
      // nf + FIELD_SIZE is not in the nullifiers mapping, but a verifier working
      // modulo FIELD_SIZE could accept it as nf: it must be rejected
      await expect(
        pool.privateTransfer(
          [validNullifiers[0] + FIELD_SIZE, validNullifiers[1]],
          newCommitments,
          [randomEncryptedNote(), randomEncryptedNote()],
          badProof,
        ),
      ).to.be.revertedWithCustomError(pool, "InvalidNullifier");
    });

    it("Should reject an output commitment of 0 whatever the proof", async function () {
      // The Merkle tree does not accept a 0 leaf
      await expect(
        pool.privateTransfer(
          validNullifiers,
          [0n, newCommitments[1]],
          [randomEncryptedNote(), randomEncryptedNote()],
          badProof,
        ),
      ).to.be.revertedWithCustomError(pool, "InvalidCommitment");
    });

    it("Should reject an output commitment that is not a field element whatever the proof", async function () {
      await expect(
        pool.privateTransfer(
          validNullifiers,
          [newCommitments[0] + FIELD_SIZE, newCommitments[1]],
          [randomEncryptedNote(), randomEncryptedNote()],
          badProof,
        ),
      ).to.be.revertedWithCustomError(pool, "InvalidCommitment");
    });

    it("Should reject an existing output commitment whatever the proof", async function () {
      await expect(
        pool.privateTransfer(
          validNullifiers,
          [await commitmentOf(aliceNotes[0]), newCommitments[1]],
          [randomEncryptedNote(), randomEncryptedNote()],
          badProof,
        ),
      ).to.be.revertedWithCustomError(pool, "DuplicateCommitment");
    });
  });

  describe("unshield", function () {
    // Alice owns a note of 100 tokens (nonce 1)
    let aliceNote: Note;

    beforeEach(async function () {
      aliceNote = { pk: alicePk, amount: 100n, nonce: 1n };
      await shield(aliceNote);
    });

    // Unshields `note`, owned by Alice, to `receiver`, from `from` (Alice by
    // default). The public inputs (root, nullifier and amount) are computed
    // from this valid note, as an honest client would. By default the proof is
    // a valid Groth16 proof for these public inputs; a test can send another
    // `proof` to check that the contract rejects it.
    async function unshield(
      note: Note,
      receiver: string,
      from = alice,
      proof?: SolidityProof,
    ) {
      const valid = await proveUnshieldForPool(pool, note, ALICE_SK, receiver);
      return pool
        .connect(from)
        .unshield(
          valid.root,
          await nullifierOf(note, ALICE_SK),
          receiver,
          note.amount,
          proof ?? valid.proof,
        );
    }

    it("Should send the note's amount to the receiver and emit events", async function () {
      const nullifier = await nullifierOf(aliceNote, ALICE_SK);

      const tx = unshield(aliceNote, carol.address);

      await expect(tx)
        .to.emit(pool, "NullifierRevealed")
        .withArgs(nullifier)
        .and.to.emit(pool, "Unshielded")
        .withArgs(carol.address, 100n);
      await expect(tx).to.changeTokenBalances(
        ethers,
        token,
        [pool, carol],
        [-100n, 100n],
      );

      expect(await pool.nullifiers(nullifier)).to.equal(true);
    });

    it("Should let anyone send a valid proof, to its receiver only", async function () {
      // Bob relays Alice's unshield to Carol: the tokens still go to Carol
      await expect(
        unshield(aliceNote, carol.address, bob),
      ).to.changeTokenBalances(ethers, token, [pool, carol], [-100n, 100n]);
    });

    it("Should reject a pending unshield replayed to another receiver", async function () {
      // Bob copies Alice's pending transaction with himself as the receiver:
      // the receiver is a public input of the proof
      const { root, proof } = await proveUnshieldForPool(
        pool,
        aliceNote,
        ALICE_SK,
        carol.address,
      );

      await expect(
        pool
          .connect(bob)
          .unshield(
            root,
            await nullifierOf(aliceNote, ALICE_SK),
            bob.address,
            100n,
            proof,
          ),
      ).to.be.revertedWithCustomError(pool, "InvalidProof");
    });

    it("Should accept a proof for an older root", async function () {
      // Alice proves against the current root, then another note is shielded
      // before her transaction: her root is no longer the current one
      const { root, proof } = await proveUnshieldForPool(
        pool,
        aliceNote,
        ALICE_SK,
        carol.address,
      );
      await shield({ pk: bobPk, amount: 10n, nonce: 2n }, bob);
      expect(await pool.currentRoot()).to.not.equal(root);

      await expect(
        pool.unshield(
          root,
          await nullifierOf(aliceNote, ALICE_SK),
          carol.address,
          100n,
          proof,
        ),
      ).to.changeTokenBalances(ethers, token, [pool, carol], [-100n, 100n]);
    });

    it("Should reject a root the tree never had", async function () {
      const { root, proof } = await proveUnshieldForPool(
        pool,
        aliceNote,
        ALICE_SK,
        carol.address,
      );

      await expect(
        pool.unshield(
          root + 1n,
          await nullifierOf(aliceNote, ALICE_SK),
          carol.address,
          100n,
          proof,
        ),
      ).to.be.revertedWithCustomError(pool, "UnknownRoot");
    });

    it("Should reject an invalid proof", async function () {
      await expect(
        unshield(aliceNote, carol.address, alice, INVALID_PROOF),
      ).to.be.revertedWithCustomError(pool, "InvalidProof");
    });

    it("Should revert if the public amount is not the note's amount", async function () {
      const { root, proof } = await proveUnshieldForPool(
        pool,
        aliceNote,
        ALICE_SK,
        alice.address,
      );

      await expect(
        pool.unshield(
          root,
          await nullifierOf(aliceNote, ALICE_SK),
          alice.address,
          50n,
          proof,
        ),
      ).to.be.revertedWithCustomError(pool, "InvalidProof");
    });

    it("Should revert if the public nullifier is not the note's", async function () {
      const { root, proof } = await proveUnshieldForPool(
        pool,
        aliceNote,
        ALICE_SK,
        alice.address,
      );

      await expect(
        pool.unshield(root, 123n, alice.address, 100n, proof),
      ).to.be.revertedWithCustomError(pool, "InvalidProof");
    });

    it("Should revert when unshielding the same note twice", async function () {
      await unshield(aliceNote, alice.address);

      await expect(
        unshield(aliceNote, alice.address),
      ).to.be.revertedWithCustomError(pool, "AlreadySpent");
    });

    it("Should reject an already revealed nullifier whatever the proof", async function () {
      await unshield(aliceNote, alice.address);

      await expect(
        unshield(aliceNote, alice.address, alice, INVALID_PROOF),
      ).to.be.revertedWithCustomError(pool, "AlreadySpent");
    });

    it("Should reject a nullifier that is not a field element whatever the proof", async function () {
      await expect(
        pool.unshield(
          await pool.currentRoot(),
          (await nullifierOf(aliceNote, ALICE_SK)) + FIELD_SIZE,
          alice.address,
          100n,
          INVALID_PROOF,
        ),
      ).to.be.revertedWithCustomError(pool, "InvalidNullifier");
    });

    it("Should reject an amount greater than 2^64 - 1 whatever the proof", async function () {
      // 100 + FIELD_SIZE is the same field element as 100: without the amount
      // check, a valid proof for 100 tokens could withdraw 100 + FIELD_SIZE
      for (const amount of [MAX_AMOUNT + 1n, 100n + FIELD_SIZE]) {
        await expect(
          pool.unshield(
            await pool.currentRoot(),
            await nullifierOf(aliceNote, ALICE_SK),
            alice.address,
            amount,
            INVALID_PROOF,
          ),
        ).to.be.revertedWithCustomError(pool, "InvalidAmount");
      }
    });

    it("Should revert if the receiver is the zero address", async function () {
      // The SDK refuses to prove for the zero address: the contract checks it
      // first
      await expect(
        pool.unshield(
          await pool.currentRoot(),
          await nullifierOf(aliceNote, ALICE_SK),
          ethers.ZeroAddress,
          100n,
          INVALID_PROOF,
        ),
      ).to.be.revertedWithCustomError(pool, "ZeroAddress");
    });

    it("Should revert when unshielding a note already spent by a transfer", async function () {
      const other = { pk: alicePk, amount: 50n, nonce: 2n };
      await shield(other);
      await transfer(
        [aliceNote, other],
        [
          { pk: bobPk, amount: 150n, nonce: 3n },
          { pk: alicePk, amount: 0n, nonce: 4n },
        ],
      );

      await expect(
        unshield(aliceNote, alice.address),
      ).to.be.revertedWithCustomError(pool, "AlreadySpent");
    });

    it("Should unshield a note of amount 0", async function () {
      // Alice shields a second note, then turns both into 150 + 0
      const other = { pk: alicePk, amount: 50n, nonce: 2n };
      const zero = { pk: alicePk, amount: 0n, nonce: 4n };
      await shield(other);
      await transfer(
        [aliceNote, other],
        [{ pk: alicePk, amount: 150n, nonce: 3n }, zero],
      );

      const tx = unshield(zero, carol.address);

      await expect(tx).to.emit(pool, "Unshielded").withArgs(carol.address, 0n);
      await expect(tx).to.changeTokenBalances(
        ethers,
        token,
        [pool, carol],
        [0n, 0n],
      );
    });
  });
});
