// Checks that @zeth/sdk computes exactly what the ShieldedPool contract
// computes: if they disagreed, a client would build transactions the contract
// rejects, or fail to find its notes.
import { expect } from "chai";
import { network } from "hardhat";
import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/types";
import * as sdk from "@zeth/sdk";

import type {
  MockERC20,
  ShieldedPool,
} from "../types/ethers-contracts/index.js";
import {
  deployPool,
  proveShieldForPool,
  proveTransferForPool,
  proveUnshieldForPool,
} from "./helpers.js";

const { ethers } = await network.create();

describe("SDK consistency with the contract", function () {
  let token: MockERC20;
  let pool: ShieldedPool;
  let alice: HardhatEthersSigner;

  beforeEach(async function () {
    [alice] = await ethers.getSigners();
    token = await ethers.deployContract("MockERC20");
    pool = await deployPool(ethers, await token.getAddress());
    await token.mint(alice.address, 1000n);
    await token.approve(await pool.getAddress(), 1000n);
  });

  it("Should use the same constants", async function () {
    expect(await pool.FIELD_SIZE()).to.equal(sdk.FIELD_SIZE);
    expect(await pool.MAX_AMOUNT()).to.equal(sdk.MAX_AMOUNT);
    expect(await pool.DS_SK()).to.equal(sdk.DS_SK);
    expect(await pool.DS_CMT()).to.equal(sdk.DS_CMT);
    expect(await pool.DS_NF()).to.equal(sdk.DS_NF);
    expect(await pool.ENCRYPTED_NOTE_SIZE()).to.equal(
      BigInt(sdk.ENCRYPTED_NOTE_SIZE),
    );
    expect(await pool.MAX_TREE_DEPTH()).to.equal(BigInt(sdk.MAX_TREE_DEPTH));
    expect(await pool.MAX_LEAVES()).to.equal(BigInt(sdk.MAX_LEAVES));
  });

  it("Should derive the same public keys", async function () {
    for (const sk of [1n, sdk.FIELD_SIZE - 1n, sdk.generateSecretKey()]) {
      expect(sdk.derivePublicKey(sk)).to.equal(await pool.derivePublicKey(sk));
    }
  });

  it("Should compute the same commitments", async function () {
    const pk = sdk.derivePublicKey(sdk.generateSecretKey());
    for (const amount of [0n, 1n, sdk.MAX_AMOUNT]) {
      const note = sdk.createNote(pk, amount);
      expect(sdk.computeCommitment(note)).to.equal(
        await pool.computeCommitment(note.pk, note.amount, note.nonce),
      );
    }
  });

  it("Should compute the same nullifiers", async function () {
    const sk = sdk.generateSecretKey();
    const commitment = sdk.computeCommitment(
      sdk.createNote(sdk.derivePublicKey(sk), 10n),
    );
    expect(sdk.computeNullifier(commitment, sk)).to.equal(
      await pool.computeNullifier(commitment, sk),
    );
  });

  it("Should compute the same hashes of encrypted notes", async function () {
    const { encPk } = sdk.deriveEncryptionKeys(sdk.generateSecretKey());
    const pk = sdk.derivePublicKey(sdk.generateSecretKey());
    const encryptedNote0 = sdk.encryptNote(sdk.createNote(pk, 1n), encPk);
    const encryptedNote1 = sdk.encryptNote(sdk.createNote(pk, 2n), encPk);

    expect(sdk.hashEncryptedNote(encryptedNote0)).to.equal(
      await pool.hashEncryptedNote(encryptedNote0),
    );
    expect(sdk.hashEncryptedNotes(encryptedNote0, encryptedNote1)).to.equal(
      await pool.hashEncryptedNotes(encryptedNote0, encryptedNote1),
    );
  });

  it("Should reject the same invalid values", async function () {
    const pk = sdk.derivePublicKey(1n);
    // amount + p has the same commitment as amount: both must reject it
    const badNote = { pk, amount: 1n + sdk.FIELD_SIZE, nonce: 1n };
    expect(() => sdk.computeCommitment(badNote)).to.throw(RangeError);
    await expect(
      pool.computeCommitment(badNote.pk, badNote.amount, badNote.nonce),
    ).to.be.revertedWithCustomError(pool, "InvalidAmount");

    expect(() => sdk.derivePublicKey(0n)).to.throw(RangeError);
    await expect(pool.derivePublicKey(0n)).to.be.revertedWithCustomError(
      pool,
      "InvalidSecretKey",
    );
  });

  it("Should rebuild the same tree and let the recipient find their note", async function () {
    const aliceSk = sdk.generateSecretKey();
    const aliceAddress = sdk.deriveAddress(aliceSk);
    const bobSk = sdk.generateSecretKey();
    const bobAddress = sdk.deriveAddress(bobSk);

    // Rebuilds the tree from the NoteCreated events and checks its root
    async function checkTree(): Promise<sdk.MerkleTree> {
      const events = await pool.queryFilter(pool.filters.NoteCreated());
      const tree = sdk.MerkleTree.fromNoteCreatedEvents(
        events.map((event) => ({
          commitment: event.args.commitment,
          leafIndex: event.args.leafIndex,
        })),
      );
      expect(tree.root).to.equal(await pool.currentRoot());
      return tree;
    }

    expect((await checkTree()).root).to.equal(0n);

    // Alice shields two notes for herself, with real encrypted notes and proofs
    const aliceNotes: [sdk.Note, sdk.Note] = [
      sdk.createNote(aliceAddress.pk, 60n),
      sdk.createNote(aliceAddress.pk, 40n),
    ];
    for (const note of aliceNotes) {
      const encryptedNote = sdk.encryptNote(note, aliceAddress.encPk);
      await pool.shield(
        sdk.computeCommitment(note),
        note.amount,
        encryptedNote,
        await proveShieldForPool(
          note,
          ethers.hexlify(encryptedNote),
          alice.address,
        ),
      );
      await checkTree();
    }

    // Alice sends 70 tokens to Bob and keeps 30
    const outputs: [sdk.Note, sdk.Note] = [
      sdk.createNote(bobAddress.pk, 70n),
      sdk.createNote(aliceAddress.pk, 30n),
    ];
    const encryptedNotes: [string, string] = [
      ethers.hexlify(sdk.encryptNote(outputs[0], bobAddress.encPk)),
      ethers.hexlify(sdk.encryptNote(outputs[1], aliceAddress.encPk)),
    ];
    // The SDK computes the public inputs, with Merkle proofs built from the
    // NoteCreated events
    const { publicInputs, proof: transferProof } = await proveTransferForPool(
      pool,
      aliceSk,
      aliceNotes,
      outputs,
      encryptedNotes,
    );
    await pool.privateTransfer(
      publicInputs.root,
      publicInputs.nullifiers,
      publicInputs.commitments,
      encryptedNotes,
      transferProof,
    );
    const tree = await checkTree();

    // A Merkle proof built by the SDK is for a root the contract knows
    const proof = tree.generateProof(
      tree.indexOf(sdk.computeCommitment(outputs[0])),
    );
    expect(sdk.MerkleTree.verifyProof(proof)).to.equal(true);
    expect(await pool.knownRoots(proof.root)).to.equal(true);

    // Bob scans every NoteCreated event and finds exactly his note
    const bobKeys = sdk.deriveRecipientKeys(bobSk);
    const events = await pool.queryFilter(pool.filters.NoteCreated());
    const bobNotes = events
      .map((event) =>
        sdk.decryptNote(
          ethers.getBytes(event.args.encryptedNote),
          event.args.commitment,
          bobKeys,
        ),
      )
      .filter((note) => note !== null);
    expect(bobNotes).to.deep.equal([outputs[0]]);

    // Bob unshields his note to his own address, with a Merkle proof built by
    // the SDK from the NoteCreated events
    const bobAccount = (await ethers.getSigners())[1];
    const { root, proof: unshieldProof } = await proveUnshieldForPool(
      pool,
      bobNotes[0],
      bobSk,
      bobAccount.address,
    );
    await expect(
      pool.unshield(
        root,
        sdk.computeNoteNullifier(bobNotes[0], bobSk),
        bobAccount.address,
        bobNotes[0].amount,
        unshieldProof,
      ),
    ).to.changeTokenBalances(ethers, token, [pool, bobAccount], [-70n, 70n]);
  });
});
