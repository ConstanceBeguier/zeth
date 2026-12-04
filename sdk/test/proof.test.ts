import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { expect } from "chai";

import {
  type MerkleProof,
  type Note,
  type PrivateTransferProof,
  type ProvingArtifacts,
  type ShieldProof,
  type UnshieldProof,
  type VerificationKey,
  FIELD_SIZE,
  MerkleTree,
  computeNoteNullifier,
  createNote,
  deriveAddress,
  deriveRecipientKeys,
  encryptNote,
  generateSecretKey,
  hashEncryptedNote,
  hashEncryptedNotes,
  computeCommitment,
  provePrivateTransfer,
  proveShield,
  proveUnshield,
  terminateProver,
  toSolidityProof,
  verifyPrivateTransferProof,
  verifyShieldProof,
  verifyUnshieldProof,
} from "../src/index.ts";

// Trusted setup files of the circuits
function artifact(file: string): string {
  return fileURLToPath(
    new URL(`../../circuits/artifacts/${file}`, import.meta.url),
  );
}
const SHIELD_WASM = artifact("shield.wasm");
const SHIELD_ZKEY = artifact("shield.zkey");
const DEPOSITOR = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const RECEIVER = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";

// Reads a verification key from circuits/artifacts
function verificationKey(circuit: string): VerificationKey {
  return JSON.parse(readFileSync(artifact(`${circuit}.vkey.json`), "utf8"));
}

describe("proof", function () {
  const shieldArtifacts: ProvingArtifacts = {
    wasm: SHIELD_WASM,
    zkey: SHIELD_ZKEY,
  };
  const shieldVerificationKey = verificationKey("shield");

  const sk = generateSecretKey();
  const { pk } = deriveAddress(sk);
  const note = createNote(pk, 100n);
  const encryptedNote = encryptNote(note, deriveRecipientKeys(sk).encPk);
  let shield: ShieldProof;

  before(async function () {
    shield = await proveShield(note, encryptedNote, DEPOSITOR, shieldArtifacts);
  });

  after(async function () {
    // Otherwise snarkjs's worker threads would prevent Mocha from exiting
    await terminateProver();
  });

  describe("proveShield", function () {
    it("Should return the public inputs the contract computes", function () {
      expect(shield.publicInputs).to.deep.equal({
        commitment: computeCommitment(note),
        amount: 100n,
        encryptedNoteHash: hashEncryptedNote(encryptedNote),
        depositor: BigInt(DEPOSITOR),
      });
    });

    it("Should accept the artifacts' content instead of their paths", async function () {
      const proof = await proveShield(note, encryptedNote, DEPOSITOR, {
        wasm: readFileSync(SHIELD_WASM),
        zkey: readFileSync(SHIELD_ZKEY),
      });
      expect(await verifyShieldProof(shieldVerificationKey, proof)).to.equal(
        true,
      );
    });

    it("Should reject what the contract rejects", async function () {
      const cases: [Parameters<typeof proveShield>, RegExp][] = [
        [
          [createNote(pk, 0n), encryptedNote, DEPOSITOR, shieldArtifacts],
          /amount must not be 0/,
        ],
        [
          [note, encryptedNote.slice(1), DEPOSITOR, shieldArtifacts],
          /88 bytes/,
        ],
        [
          [note, encryptedNote, "0x1234", shieldArtifacts],
          /invalid depositor address/,
        ],
        [
          [{ ...note, pk: 0n }, encryptedNote, DEPOSITOR, shieldArtifacts],
          /public key/,
        ],
      ];
      for (const [args, message] of cases) {
        let error: unknown;
        try {
          await proveShield(...args);
        } catch (e) {
          error = e;
        }
        expect(error).to.be.instanceOf(RangeError);
        expect((error as Error).message).to.match(message);
      }
    });
  });

  describe("verifyShieldProof", function () {
    it("Should accept a valid proof", async function () {
      expect(await verifyShieldProof(shieldVerificationKey, shield)).to.equal(
        true,
      );
    });

    it("Should reject the proof for any other public input", async function () {
      // Each public input is bound to the proof: in particular, a pending
      // shield cannot be replayed from another address
      for (const name of [
        "commitment",
        "amount",
        "encryptedNoteHash",
        "depositor",
      ] as const) {
        const publicInputs = {
          ...shield.publicInputs,
          [name]: shield.publicInputs[name] + 1n,
        };
        expect(
          await verifyShieldProof(shieldVerificationKey, {
            ...shield,
            publicInputs,
          }),
          name,
        ).to.equal(false);
      }
    });

    it("Should reject a malformed proof", async function () {
      for (const proof of [
        { ...shield.proof, pi_a: ["x"] },
        { ...shield.proof, pi_b: [] },
        {} as typeof shield.proof,
      ]) {
        expect(
          await verifyShieldProof(shieldVerificationKey, { ...shield, proof }),
        ).to.equal(false);
      }
    });

    it("Should reject public inputs that are not field elements", async function () {
      // commitment + FIELD_SIZE is the same field element as commitment
      const publicInputs = {
        ...shield.publicInputs,
        commitment: shield.publicInputs.commitment + FIELD_SIZE,
      };
      expect(
        await verifyShieldProof(shieldVerificationKey, {
          ...shield,
          publicInputs,
        }),
      ).to.equal(false);
    });
  });

  describe("unshield", function () {
    const unshieldArtifacts: ProvingArtifacts = {
      wasm: artifact("unshield.wasm"),
      zkey: artifact("unshield.zkey"),
    };
    const unshieldVerificationKey = verificationKey("unshield");

    // A tree of 5 notes, with Alice's note at leaf 2
    const others = Array.from({ length: 4 }, () =>
      computeCommitment(createNote(deriveAddress(generateSecretKey()).pk, 1n)),
    );
    const tree = new MerkleTree([
      ...others.slice(0, 2),
      computeCommitment(note),
      ...others.slice(2),
    ]);
    const merkleProof = tree.generateProof(2);
    let unshield: UnshieldProof;

    before(async function () {
      unshield = await proveUnshield(
        note,
        sk,
        merkleProof,
        RECEIVER,
        unshieldArtifacts,
      );
    });

    it("Should return the public inputs the contract computes", function () {
      expect(unshield.publicInputs).to.deep.equal({
        root: tree.root,
        nullifier: computeNoteNullifier(note, sk),
        amount: 100n,
        receiver: BigInt(RECEIVER),
      });
    });

    it("Should prove a valid unshield", async function () {
      expect(
        await verifyUnshieldProof(unshieldVerificationKey, unshield),
      ).to.equal(true);
    });

    it("Should prove a note alone in its tree", async function () {
      // One leaf: depth 0, no sibling, and the root is the leaf
      const proof = await proveUnshield(
        note,
        sk,
        new MerkleTree([computeCommitment(note)]).generateProof(0),
        RECEIVER,
        unshieldArtifacts,
      );
      expect(
        await verifyUnshieldProof(unshieldVerificationKey, proof),
      ).to.equal(true);
    });

    it("Should reject what the contract rejects", async function () {
      const otherSk = generateSecretKey();
      const tamperedProof = {
        ...merkleProof,
        siblings: [
          merkleProof.siblings[0] + 1n,
          ...merkleProof.siblings.slice(1),
        ],
      };
      const cases: [Parameters<typeof proveUnshield>, RegExp][] = [
        [
          [note, otherSk, merkleProof, RECEIVER, unshieldArtifacts],
          /does not own this note/,
        ],
        [
          [note, sk, tree.generateProof(0), RECEIVER, unshieldArtifacts],
          /not for this note/,
        ],
        [
          [note, sk, tamperedProof, RECEIVER, unshieldArtifacts],
          /invalid Merkle proof/,
        ],
        [
          [
            note,
            sk,
            { ...merkleProof, siblings: Array<bigint>(21).fill(1n) },
            RECEIVER,
            unshieldArtifacts,
          ],
          /invalid Merkle proof/,
        ],
        // Same low bits as the index of the note: the tree accepts them, the
        // circuit does not
        ...[
          merkleProof.index + 2 ** merkleProof.siblings.length,
          merkleProof.index - 2 ** 32,
          merkleProof.index + 0.5,
        ].map((index): [Parameters<typeof proveUnshield>, RegExp] => [
          [note, sk, { ...merkleProof, index }, RECEIVER, unshieldArtifacts],
          /invalid Merkle proof/,
        ]),
        [
          [note, sk, merkleProof, "0x1234", unshieldArtifacts],
          /invalid receiver address/,
        ],
        [
          [
            note,
            sk,
            merkleProof,
            "0x0000000000000000000000000000000000000000",
            unshieldArtifacts,
          ],
          /invalid receiver address/,
        ],
      ];
      for (const [args, message] of cases) {
        let error: unknown;
        try {
          await proveUnshield(...args);
        } catch (e) {
          error = e;
        }
        expect(error, String(message)).to.be.instanceOf(Error);
        expect((error as Error).message).to.match(message);
      }
    });

    it("Should reject the proof for any other public input", async function () {
      // In particular, a pending unshield cannot be replayed to another
      // receiver
      for (const name of ["root", "nullifier", "amount", "receiver"] as const) {
        const publicInputs = {
          ...unshield.publicInputs,
          [name]: unshield.publicInputs[name] + 1n,
        };
        expect(
          await verifyUnshieldProof(unshieldVerificationKey, {
            ...unshield,
            publicInputs,
          }),
          name,
        ).to.equal(false);
      }
    });

    it("Should reject a shield proof", async function () {
      // Each circuit has its own verification key
      expect(
        await verifyUnshieldProof(unshieldVerificationKey, {
          proof: shield.proof,
          publicInputs: unshield.publicInputs,
        }),
      ).to.equal(false);
    });
  });

  describe("private transfer", function () {
    const transferArtifacts: ProvingArtifacts = {
      wasm: artifact("private_transfer.wasm"),
      zkey: artifact("private_transfer.zkey"),
    };
    const transferVerificationKey = verificationKey("private_transfer");

    // Alice spends 60 + 40 and creates 70 for Bob and 30 for herself
    const bobPk = deriveAddress(generateSecretKey()).pk;
    const inputs: [Note, Note] = [createNote(pk, 60n), createNote(pk, 40n)];
    const outputs: [Note, Note] = [createNote(bobPk, 70n), createNote(pk, 30n)];
    const encryptedNotes: [Uint8Array, Uint8Array] = [
      encryptNote(outputs[0], deriveRecipientKeys(sk).encPk),
      encryptNote(outputs[1], deriveRecipientKeys(sk).encPk),
    ];
    // A tree of 5 notes, with Alice's notes at leaves 1 and 4: their Merkle
    // proofs have different lengths
    const other = () =>
      computeCommitment(createNote(deriveAddress(generateSecretKey()).pk, 1n));
    const tree = new MerkleTree([
      other(),
      computeCommitment(inputs[0]),
      other(),
      other(),
      computeCommitment(inputs[1]),
    ]);
    const merkleProofs: [MerkleProof, MerkleProof] = [
      tree.generateProof(1),
      tree.generateProof(4),
    ];
    let transfer: PrivateTransferProof;

    before(async function () {
      transfer = await provePrivateTransfer(
        sk,
        inputs,
        merkleProofs,
        outputs,
        encryptedNotes,
        transferArtifacts,
      );
    });

    it("Should return the public inputs the contract computes", function () {
      expect(transfer.publicInputs).to.deep.equal({
        root: tree.root,
        nullifiers: inputs.map((note) => computeNoteNullifier(note, sk)),
        commitments: outputs.map(computeCommitment),
        encryptedNotesHash: hashEncryptedNotes(...encryptedNotes),
      });
    });

    it("Should prove a valid transfer", async function () {
      expect(
        await verifyPrivateTransferProof(transferVerificationKey, transfer),
      ).to.equal(true);
    });

    it("Should reject what the contract rejects", async function () {
      const otherTree = new MerkleTree([
        computeCommitment(inputs[0]),
        computeCommitment(inputs[1]),
      ]);
      const tampered = {
        ...merkleProofs[1],
        siblings: [
          merkleProofs[1].siblings[0] + 1n,
          ...merkleProofs[1].siblings.slice(1),
        ],
      };
      const args = (
        changes: Partial<{
          sk: bigint;
          inputs: [Note, Note];
          merkleProofs: [MerkleProof, MerkleProof];
          outputs: [Note, Note];
          encryptedNotes: [Uint8Array, Uint8Array];
        }>,
      ): Parameters<typeof provePrivateTransfer> => [
        changes.sk ?? sk,
        changes.inputs ?? inputs,
        changes.merkleProofs ?? merkleProofs,
        changes.outputs ?? outputs,
        changes.encryptedNotes ?? encryptedNotes,
        transferArtifacts,
      ];
      const cases: [Parameters<typeof provePrivateTransfer>, RegExp][] = [
        [args({ sk: generateSecretKey() }), /does not own this note/],
        [
          args({
            inputs: [inputs[0], inputs[0]],
            merkleProofs: [merkleProofs[0], merkleProofs[0]],
          }),
          /spent twice/,
        ],
        [
          args({ merkleProofs: [merkleProofs[1], merkleProofs[0]] }),
          /not for this note/,
        ],
        [
          args({ merkleProofs: [merkleProofs[0], tampered] }),
          /invalid Merkle proof/,
        ],
        [
          args({ merkleProofs: [merkleProofs[0], otherTree.generateProof(1)] }),
          /same root/,
        ],
        [args({ outputs: [outputs[0], outputs[0]] }), /new notes/],
        [
          args({ outputs: [{ ...inputs[0], amount: 60n }, inputs[1]] }),
          /new notes/,
        ],
        [
          args({ outputs: [createNote(bobPk, 71n), outputs[1]] }),
          /same total amount/,
        ],
        [
          args({ outputs: [{ ...outputs[0], pk: 0n }, outputs[1]] }),
          /public key/,
        ],
        [
          args({
            encryptedNotes: [encryptedNotes[0].slice(1), encryptedNotes[1]],
          }),
          /88 bytes/,
        ],
      ];
      for (const [callArgs, message] of cases) {
        let error: unknown;
        try {
          await provePrivateTransfer(...callArgs);
        } catch (e) {
          error = e;
        }
        expect(error, String(message)).to.be.instanceOf(Error);
        expect((error as Error).message).to.match(message);
      }
    });

    it("Should reject the proof for any other public input", async function () {
      const { root, nullifiers, commitments, encryptedNotesHash } =
        transfer.publicInputs;
      const changed: [string, PrivateTransferProof["publicInputs"]][] = [
        ["root", { ...transfer.publicInputs, root: root + 1n }],
        ...[0, 1].flatMap((i) => [
          [
            `nullifiers[${i}]`,
            {
              ...transfer.publicInputs,
              nullifiers: nullifiers.map((n, j) => (i === j ? n + 1n : n)),
            },
          ] as [string, PrivateTransferProof["publicInputs"]],
          [
            `commitments[${i}]`,
            {
              ...transfer.publicInputs,
              commitments: commitments.map((c, j) => (i === j ? c + 1n : c)),
            },
          ] as [string, PrivateTransferProof["publicInputs"]],
        ]),
        [
          "encryptedNotesHash",
          {
            ...transfer.publicInputs,
            encryptedNotesHash: encryptedNotesHash + 1n,
          },
        ],
      ];
      for (const [name, publicInputs] of changed) {
        expect(
          await verifyPrivateTransferProof(transferVerificationKey, {
            ...transfer,
            publicInputs,
          }),
          name,
        ).to.equal(false);
      }
    });
  });

  describe("toSolidityProof", function () {
    it("Should swap the coordinates of each element of b", function () {
      const { pi_a, pi_b, pi_c } = shield.proof;
      expect(toSolidityProof(shield.proof)).to.deep.equal({
        a: [BigInt(pi_a[0]), BigInt(pi_a[1])],
        b: [
          [BigInt(pi_b[0][1]), BigInt(pi_b[0][0])],
          [BigInt(pi_b[1][1]), BigInt(pi_b[1][0])],
        ],
        c: [BigInt(pi_c[0]), BigInt(pi_c[1])],
      });
    });
  });
});
