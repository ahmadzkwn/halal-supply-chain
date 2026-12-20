import { expect } from "chai";
import { network } from "hardhat";

/**
 * Automated version of the Phase-1 Remix test plan (Section 7 of the Phase-1 report),
 * now running on Hardhat. Run with:  npx hardhat test
 */
const { ethers, networkHelpers } = await network.create();

// BatchStatus enum values, in the same order as the contract
const Status = {
  Created: 0n,
  Certified: 1n,
  TransferredToDistributor: 2n,
  InTransit: 3n,
  TransferredToRetailer: 4n,
  AtRetailer: 5n,
};

const BATCH = "OMG-2026-001";
const PRODUCT = "PureSea Halal Omega-3 Softgel 1000mg";
const CERT = "JAKIM-MS1500-2026-0881";

async function deployWithRolesFixture() {
  // Same account plan as Phase-1: Admin, Producer, Halal Authority, Distributor, Retailer,
  // an account with no role, and a second Producer that does not own the test batch.
  const [admin, producer, authority, distributor, retailer, stranger, producer2] =
    await ethers.getSigners();

  const supplyChain = await ethers.deployContract("HalalSupplyChain");

  await supplyChain.registerProducer(producer.address);
  await supplyChain.registerHalalAuthority(authority.address);
  await supplyChain.registerDistributor(distributor.address);
  await supplyChain.registerRetailer(retailer.address);
  await supplyChain.registerProducer(producer2.address);

  return { supplyChain, admin, producer, authority, distributor, retailer, stranger, producer2 };
}

async function createdBatchFixture() {
  const f = await deployWithRolesFixture();
  await f.supplyChain
    .connect(f.producer)
    .createBatch(BATCH, PRODUCT, "2026-12-01", "2028-12-01");
  return f;
}

async function certifiedBatchFixture() {
  const f = await createdBatchFixture();
  await f.supplyChain.connect(f.authority).certifyBatch(BATCH, CERT);
  return f;
}

describe("HalalSupplyChain", function () {
  describe("Deployment & role registration (UC1)", function () {
    it("sets the deployer as System Admin", async function () {
      const { supplyChain, admin } = await networkHelpers.loadFixture(deployWithRolesFixture);
      expect(await supplyChain.admin()).to.equal(admin.address);
    });

    it("registers each role and emits RoleAssigned", async function () {
      const { supplyChain, admin, stranger } =
        await networkHelpers.loadFixture(deployWithRolesFixture);

      await expect(supplyChain.connect(admin).registerRetailer(stranger.address))
        .to.emit(supplyChain, "RoleAssigned")
        .withArgs("Retailer", stranger.address);
      expect(await supplyChain.retailers(stranger.address)).to.equal(true);
    });

    it("rejects the zero address", async function () {
      const { supplyChain } = await networkHelpers.loadFixture(deployWithRolesFixture);
      await expect(supplyChain.registerProducer(ethers.ZeroAddress)).to.be.revertedWith(
        "Invalid address: Zero address not allowed",
      );
    });

    it("rejects registering an address that already holds the role", async function () {
      const { supplyChain, producer, authority, distributor, retailer } =
        await networkHelpers.loadFixture(deployWithRolesFixture);
      await expect(supplyChain.registerProducer(producer.address)).to.be.revertedWith(
        "Validation error: Address is already a registered Producer",
      );
      await expect(supplyChain.registerHalalAuthority(authority.address)).to.be.revertedWith(
        "Validation error: Address is already a registered Halal Authority",
      );
      await expect(supplyChain.registerDistributor(distributor.address)).to.be.revertedWith(
        "Validation error: Address is already a registered Distributor",
      );
      await expect(supplyChain.registerRetailer(retailer.address)).to.be.revertedWith(
        "Validation error: Address is already a registered Retailer",
      );
    });

    it("lets one address hold several roles", async function () {
      const { supplyChain, producer } = await networkHelpers.loadFixture(deployWithRolesFixture);
      await supplyChain.registerRetailer(producer.address);
      expect(await supplyChain.producers(producer.address)).to.equal(true);
      expect(await supplyChain.retailers(producer.address)).to.equal(true);
    });
  });

  describe("Test 1: complete supply-chain lifecycle (good-day case)", function () {
    it("moves one batch from Producer to Retailer with every event emitted", async function () {
      const { supplyChain, producer, authority, distributor, retailer, stranger } =
        await networkHelpers.loadFixture(deployWithRolesFixture);

      // Step 1 - UC2 createBatch
      await expect(
        supplyChain.connect(producer).createBatch(BATCH, PRODUCT, "2026-12-01", "2028-12-01"),
      )
        .to.emit(supplyChain, "BatchCreated")
        .withArgs(BATCH, PRODUCT, producer.address, (t: bigint) => t > 0n);

      // Step 2 - UC3 certifyBatch
      await expect(supplyChain.connect(authority).certifyBatch(BATCH, CERT))
        .to.emit(supplyChain, "BatchCertified")
        .withArgs(BATCH, CERT, authority.address, (t: bigint) => t > 0n);

      // Step 3 - UC4 transferToDistributor
      await expect(supplyChain.connect(producer).transferToDistributor(BATCH, distributor.address))
        .to.emit(supplyChain, "BatchTransferred")
        .withArgs(
          BATCH,
          producer.address,
          distributor.address,
          Status.TransferredToDistributor,
          (t: bigint) => t > 0n,
        );

      // Step 4 - UC5 updateStatusInTransit
      await expect(supplyChain.connect(distributor).updateStatusInTransit(BATCH))
        .to.emit(supplyChain, "StatusUpdated")
        .withArgs(BATCH, Status.InTransit, distributor.address, (t: bigint) => t > 0n);

      // Step 5 - UC6 transferToRetailer
      await expect(supplyChain.connect(distributor).transferToRetailer(BATCH, retailer.address))
        .to.emit(supplyChain, "BatchTransferred")
        .withArgs(
          BATCH,
          distributor.address,
          retailer.address,
          Status.TransferredToRetailer,
          (t: bigint) => t > 0n,
        );

      // Step 6 - UC7 updateStatusAtRetailer
      await expect(supplyChain.connect(retailer).updateStatusAtRetailer(BATCH))
        .to.emit(supplyChain, "StatusUpdated")
        .withArgs(BATCH, Status.AtRetailer, retailer.address, (t: bigint) => t > 0n);

      // Step 7 - UC8 getBatch, read by an account with no role (like a consumer)
      const batch = await supplyChain.connect(stranger).getBatch(BATCH);
      expect(batch.batchId).to.equal(BATCH);
      expect(batch.productName).to.equal(PRODUCT);
      expect(batch.producer).to.equal(producer.address);
      expect(batch.currentOwner).to.equal(retailer.address);
      expect(batch.isCertified).to.equal(true);
      expect(batch.halalCertRef).to.equal(CERT);
      expect(batch.certifiedBy).to.equal(authority.address);
      expect(batch.status).to.equal(Status.AtRetailer);
      expect(batch.exists).to.equal(true);
    });
  });

  describe("Test 2: role enforcement (bad cases)", function () {
    it("2a - an account with no role cannot certify", async function () {
      const { supplyChain, stranger } = await networkHelpers.loadFixture(createdBatchFixture);
      await expect(supplyChain.connect(stranger).certifyBatch(BATCH, CERT)).to.be.revertedWith(
        "Access denied: Caller is not a registered Halal Authority",
      );
    });

    it("2b - an account with no role cannot create a batch", async function () {
      const { supplyChain, stranger } = await networkHelpers.loadFixture(deployWithRolesFixture);
      await expect(
        supplyChain.connect(stranger).createBatch("OMG-X", PRODUCT, "2026-12-01", "2028-12-01"),
      ).to.be.revertedWith("Access denied: Caller is not a registered Producer");
    });

    it("2c - a Producer that is not the owner cannot transfer the batch", async function () {
      const { supplyChain, producer2, distributor } =
        await networkHelpers.loadFixture(certifiedBatchFixture);
      await expect(
        supplyChain.connect(producer2).transferToDistributor(BATCH, distributor.address),
      ).to.be.revertedWith("Authorization error: Caller is not the current owner");
    });

    it("2d - a non-admin cannot register a role", async function () {
      const { supplyChain, stranger } = await networkHelpers.loadFixture(deployWithRolesFixture);
      await expect(
        supplyChain.connect(stranger).registerProducer(stranger.address),
      ).to.be.revertedWith("Access denied: Caller is not System Admin");
    });
  });

  describe("Test 3: validation & lifecycle order (bad cases)", function () {
    it("3a - duplicate batch ID is rejected", async function () {
      const { supplyChain, producer } = await networkHelpers.loadFixture(createdBatchFixture);
      await expect(
        supplyChain.connect(producer).createBatch(BATCH, PRODUCT, "2026-12-01", "2028-12-01"),
      ).to.be.revertedWith("Validation error: Batch ID already exists");
    });

    it("3b - a batch cannot be certified twice", async function () {
      const { supplyChain, authority } = await networkHelpers.loadFixture(certifiedBatchFixture);
      await expect(supplyChain.connect(authority).certifyBatch(BATCH, CERT)).to.be.revertedWith(
        "Validation error: Batch is already certified",
      );
    });

    it("3c - updating a batch that does not exist is rejected", async function () {
      const { supplyChain, distributor } = await networkHelpers.loadFixture(deployWithRolesFixture);
      await expect(
        supplyChain.connect(distributor).updateStatusInTransit("OMG-9999"),
      ).to.be.revertedWith("Validation error: Batch does not exist");
    });

    it("3d - an uncertified batch cannot be transferred", async function () {
      const { supplyChain, producer, distributor } =
        await networkHelpers.loadFixture(createdBatchFixture);
      await expect(
        supplyChain.connect(producer).transferToDistributor(BATCH, distributor.address),
      ).to.be.revertedWith("Validation error: Batch must be Halal certified before transfer");
    });

    it("3e - transfer to an address that is not a registered Distributor is rejected", async function () {
      const { supplyChain, producer, stranger } =
        await networkHelpers.loadFixture(certifiedBatchFixture);
      await expect(
        supplyChain.connect(producer).transferToDistributor(BATCH, stranger.address),
      ).to.be.revertedWith("Validation error: Recipient is not a registered Distributor");
    });

    it("rejects empty batch ID, product name and certificate reference", async function () {
      const { supplyChain, producer, authority } =
        await networkHelpers.loadFixture(createdBatchFixture);
      await expect(
        supplyChain.connect(producer).createBatch("", PRODUCT, "2026-12-01", "2028-12-01"),
      ).to.be.revertedWith("Validation error: Batch ID cannot be empty");
      await expect(
        supplyChain.connect(producer).createBatch("OMG-X", "", "2026-12-01", "2028-12-01"),
      ).to.be.revertedWith("Validation error: Product name cannot be empty");
      await expect(supplyChain.connect(authority).certifyBatch(BATCH, "")).to.be.revertedWith(
        "Validation error: Halal certificate reference cannot be empty",
      );
    });

    it("enforces the order: Retailer transfer only after In Transit", async function () {
      const { supplyChain, producer, distributor, retailer } =
        await networkHelpers.loadFixture(certifiedBatchFixture);
      await supplyChain.connect(producer).transferToDistributor(BATCH, distributor.address);
      await expect(
        supplyChain.connect(distributor).transferToRetailer(BATCH, retailer.address),
      ).to.be.revertedWith("Lifecycle error: Batch must be InTransit before transferring to Retailer");
    });

    it("only the Retailer holding the batch can confirm it At Retailer", async function () {
      const { supplyChain, producer, distributor, retailer, admin, stranger } =
        await networkHelpers.loadFixture(certifiedBatchFixture);
      await supplyChain.connect(admin).registerRetailer(stranger.address);
      await supplyChain.connect(producer).transferToDistributor(BATCH, distributor.address);
      await supplyChain.connect(distributor).updateStatusInTransit(BATCH);
      await supplyChain.connect(distributor).transferToRetailer(BATCH, retailer.address);

      await expect(supplyChain.connect(stranger).updateStatusAtRetailer(BATCH)).to.be.revertedWith(
        "Authorization error: Caller is not the current owner",
      );
    });

    it("getBatch reverts for an unknown batch ID", async function () {
      const { supplyChain } = await networkHelpers.loadFixture(deployWithRolesFixture);
      await expect(supplyChain.getBatch("OMG-9999")).to.be.revertedWith(
        "Validation error: Batch does not exist",
      );
    });
  });

  describe("Test 4: revoking roles and removing wallets", function () {
    it("revokes each role, emits RoleRevoked and clears the mapping", async function () {
      const { supplyChain, producer, authority, distributor, retailer } =
        await networkHelpers.loadFixture(deployWithRolesFixture);

      await expect(supplyChain.revokeProducer(producer.address))
        .to.emit(supplyChain, "RoleRevoked")
        .withArgs("Producer", producer.address);
      await expect(supplyChain.revokeHalalAuthority(authority.address))
        .to.emit(supplyChain, "RoleRevoked")
        .withArgs("HalalAuthority", authority.address);
      await expect(supplyChain.revokeDistributor(distributor.address))
        .to.emit(supplyChain, "RoleRevoked")
        .withArgs("Distributor", distributor.address);
      await expect(supplyChain.revokeRetailer(retailer.address))
        .to.emit(supplyChain, "RoleRevoked")
        .withArgs("Retailer", retailer.address);

      expect(await supplyChain.producers(producer.address)).to.equal(false);
      expect(await supplyChain.halalAuthorities(authority.address)).to.equal(false);
      expect(await supplyChain.distributors(distributor.address)).to.equal(false);
      expect(await supplyChain.retailers(retailer.address)).to.equal(false);
    });

    it("a revoked wallet is rejected by the contract", async function () {
      const { supplyChain, producer, authority } =
        await networkHelpers.loadFixture(createdBatchFixture);
      await supplyChain.revokeProducer(producer.address);
      await supplyChain.revokeHalalAuthority(authority.address);

      await expect(
        supplyChain.connect(producer).createBatch("OMG-X", PRODUCT, "2026-12-01", "2028-12-01"),
      ).to.be.revertedWith("Access denied: Caller is not a registered Producer");
      await expect(supplyChain.connect(authority).certifyBatch(BATCH, CERT)).to.be.revertedWith(
        "Access denied: Caller is not a registered Halal Authority",
      );
    });

    it("a revoked Distributor can no longer receive batches", async function () {
      const { supplyChain, producer, distributor } =
        await networkHelpers.loadFixture(certifiedBatchFixture);
      await supplyChain.revokeDistributor(distributor.address);
      await expect(
        supplyChain.connect(producer).transferToDistributor(BATCH, distributor.address),
      ).to.be.revertedWith("Validation error: Recipient is not a registered Distributor");
    });

    it("rejects revoking a role the address does not hold", async function () {
      const { supplyChain, stranger, producer } =
        await networkHelpers.loadFixture(deployWithRolesFixture);
      await expect(supplyChain.revokeProducer(stranger.address)).to.be.revertedWith(
        "Validation error: Address is not a registered Producer",
      );
      await expect(supplyChain.revokeRetailer(producer.address)).to.be.revertedWith(
        "Validation error: Address is not a registered Retailer",
      );
    });

    it("only the System Admin can revoke or remove", async function () {
      const { supplyChain, stranger, producer } =
        await networkHelpers.loadFixture(deployWithRolesFixture);
      await expect(
        supplyChain.connect(stranger).revokeProducer(producer.address),
      ).to.be.revertedWith("Access denied: Caller is not System Admin");
      await expect(
        supplyChain.connect(producer).removeStakeholder(producer.address),
      ).to.be.revertedWith("Access denied: Caller is not System Admin");
    });

    it("a revoked address can be registered again", async function () {
      const { supplyChain, producer } = await networkHelpers.loadFixture(deployWithRolesFixture);
      await supplyChain.revokeProducer(producer.address);
      await expect(supplyChain.registerProducer(producer.address))
        .to.emit(supplyChain, "RoleAssigned")
        .withArgs("Producer", producer.address);
      await supplyChain.connect(producer).createBatch("OMG-X", PRODUCT, "2026-12-01", "2028-12-01");
    });

    it("removeStakeholder revokes every role the wallet holds", async function () {
      const { supplyChain, producer } = await networkHelpers.loadFixture(deployWithRolesFixture);
      await supplyChain.registerDistributor(producer.address);

      const tx = supplyChain.removeStakeholder(producer.address);
      await expect(tx).to.emit(supplyChain, "RoleRevoked").withArgs("Producer", producer.address);
      await expect(tx).to.emit(supplyChain, "RoleRevoked").withArgs("Distributor", producer.address);
      expect(await supplyChain.producers(producer.address)).to.equal(false);
      expect(await supplyChain.distributors(producer.address)).to.equal(false);
    });

    it("removeStakeholder rejects an address with no role", async function () {
      const { supplyChain, stranger } = await networkHelpers.loadFixture(deployWithRolesFixture);
      await expect(supplyChain.removeStakeholder(stranger.address)).to.be.revertedWith(
        "Validation error: Address holds no stakeholder role",
      );
    });

    it("records when a Halal Authority was revoked; its certificates remain on record", async function () {
      const { supplyChain, authority } = await networkHelpers.loadFixture(certifiedBatchFixture);
      expect(await supplyChain.authorityRevokedAt(authority.address)).to.equal(0n);

      await supplyChain.revokeHalalAuthority(authority.address);
      const revokedAt = await supplyChain.authorityRevokedAt(authority.address);
      expect(revokedAt).to.equal(BigInt(await networkHelpers.time.latest()));

      const batch = await supplyChain.getBatch(BATCH);
      expect(batch.isCertified).to.equal(true);
      expect(batch.certifiedBy).to.equal(authority.address);
      expect(batch.halalCertRef).to.equal(CERT);
    });
  });

  describe("Test 5: reassigning custody of stranded batches", function () {
    async function withDistributorFixture() {
      const f = await certifiedBatchFixture();
      await f.supplyChain.connect(f.producer).transferToDistributor(BATCH, f.distributor.address);
      return f;
    }

    it("cannot take a batch away from a holder that still has its role", async function () {
      const { supplyChain, admin, stranger } =
        await networkHelpers.loadFixture(withDistributorFixture);
      await supplyChain.registerDistributor(stranger.address);
      await expect(
        supplyChain.connect(admin).reassignCustody(BATCH, stranger.address),
      ).to.be.revertedWith("Authorization error: Current holder still holds the role for this stage");
    });

    it("moves a batch from a removed Distributor to another one, who carries on", async function () {
      const { supplyChain, admin, distributor, retailer, stranger } =
        await networkHelpers.loadFixture(withDistributorFixture);
      await supplyChain.registerDistributor(stranger.address);
      await supplyChain.removeStakeholder(distributor.address);

      await expect(supplyChain.reassignCustody(BATCH, stranger.address))
        .to.emit(supplyChain, "CustodyReassigned")
        .withArgs(BATCH, distributor.address, stranger.address, admin.address, (t: bigint) => t > 0n);

      const batch = await supplyChain.getBatch(BATCH);
      expect(batch.currentOwner).to.equal(stranger.address);
      expect(batch.status).to.equal(Status.TransferredToDistributor);

      await supplyChain.connect(stranger).updateStatusInTransit(BATCH);
      await supplyChain.connect(stranger).transferToRetailer(BATCH, retailer.address);
      expect((await supplyChain.getBatch(BATCH)).currentOwner).to.equal(retailer.address);
    });

    it("the new holder must hold the role for the batch's stage", async function () {
      const { supplyChain, distributor, retailer, producer2 } =
        await networkHelpers.loadFixture(withDistributorFixture);
      await supplyChain.revokeDistributor(distributor.address);
      await expect(supplyChain.reassignCustody(BATCH, retailer.address)).to.be.revertedWith(
        "Validation error: New holder does not hold the role for this stage",
      );
      await expect(supplyChain.reassignCustody(BATCH, producer2.address)).to.be.revertedWith(
        "Validation error: New holder does not hold the role for this stage",
      );
    });

    it("moves a batch from a removed Producer to another Producer", async function () {
      const { supplyChain, producer, producer2, distributor } =
        await networkHelpers.loadFixture(certifiedBatchFixture);
      await supplyChain.revokeProducer(producer.address);
      await supplyChain.reassignCustody(BATCH, producer2.address);

      await supplyChain.connect(producer2).transferToDistributor(BATCH, distributor.address);
      const batch = await supplyChain.getBatch(BATCH);
      expect(batch.producer).to.equal(producer.address); // provenance is kept
      expect(batch.currentOwner).to.equal(distributor.address);
    });

    it("only the System Admin can reassign custody", async function () {
      const { supplyChain, distributor, stranger } =
        await networkHelpers.loadFixture(withDistributorFixture);
      await supplyChain.revokeDistributor(distributor.address);
      await expect(
        supplyChain.connect(stranger).reassignCustody(BATCH, stranger.address),
      ).to.be.revertedWith("Access denied: Caller is not System Admin");
    });

    it("rejects an unknown batch", async function () {
      const { supplyChain, producer } = await networkHelpers.loadFixture(deployWithRolesFixture);
      await expect(supplyChain.reassignCustody("OMG-9999", producer.address)).to.be.revertedWith(
        "Validation error: Batch does not exist",
      );
    });
  });

  describe("Test 6: two-step System Admin handover", function () {
    it("nominates, then the nominee accepts and takes over", async function () {
      const { supplyChain, admin, stranger } =
        await networkHelpers.loadFixture(deployWithRolesFixture);

      await expect(supplyChain.transferAdmin(stranger.address))
        .to.emit(supplyChain, "AdminTransferStarted")
        .withArgs(admin.address, stranger.address);
      expect(await supplyChain.pendingAdmin()).to.equal(stranger.address);
      expect(await supplyChain.admin()).to.equal(admin.address); // nothing changes yet

      await expect(supplyChain.connect(stranger).acceptAdmin())
        .to.emit(supplyChain, "AdminTransferred")
        .withArgs(admin.address, stranger.address);
      expect(await supplyChain.admin()).to.equal(stranger.address);
      expect(await supplyChain.pendingAdmin()).to.equal(ethers.ZeroAddress);
    });

    it("the old admin loses access and the new admin can manage roles", async function () {
      const { supplyChain, admin, stranger, producer } =
        await networkHelpers.loadFixture(deployWithRolesFixture);
      await supplyChain.transferAdmin(stranger.address);
      await supplyChain.connect(stranger).acceptAdmin();

      await expect(
        supplyChain.connect(admin).registerRetailer(admin.address),
      ).to.be.revertedWith("Access denied: Caller is not System Admin");
      await supplyChain.connect(stranger).revokeProducer(producer.address);
      expect(await supplyChain.producers(producer.address)).to.equal(false);
    });

    it("only the nominated wallet can accept", async function () {
      const { supplyChain, stranger, producer } =
        await networkHelpers.loadFixture(deployWithRolesFixture);
      await expect(supplyChain.connect(stranger).acceptAdmin()).to.be.revertedWith(
        "Access denied: Caller is not the pending System Admin",
      );
      await supplyChain.transferAdmin(stranger.address);
      await expect(supplyChain.connect(producer).acceptAdmin()).to.be.revertedWith(
        "Access denied: Caller is not the pending System Admin",
      );
    });

    it("a new nomination replaces the old one, and a nomination can be cancelled", async function () {
      const { supplyChain, admin, stranger, producer } =
        await networkHelpers.loadFixture(deployWithRolesFixture);
      await supplyChain.transferAdmin(stranger.address);
      await supplyChain.transferAdmin(producer.address);
      expect(await supplyChain.pendingAdmin()).to.equal(producer.address);

      await expect(supplyChain.cancelAdminTransfer())
        .to.emit(supplyChain, "AdminTransferCancelled")
        .withArgs(admin.address, producer.address);
      expect(await supplyChain.pendingAdmin()).to.equal(ethers.ZeroAddress);
      await expect(supplyChain.connect(producer).acceptAdmin()).to.be.revertedWith(
        "Access denied: Caller is not the pending System Admin",
      );
      await expect(supplyChain.cancelAdminTransfer()).to.be.revertedWith(
        "Validation error: No admin transfer is pending",
      );
    });

    it("rejects the zero address, the current admin and non-admin callers", async function () {
      const { supplyChain, admin, stranger } =
        await networkHelpers.loadFixture(deployWithRolesFixture);
      await expect(supplyChain.transferAdmin(ethers.ZeroAddress)).to.be.revertedWith(
        "Invalid address: Zero address not allowed",
      );
      await expect(supplyChain.transferAdmin(admin.address)).to.be.revertedWith(
        "Validation error: Address is already the System Admin",
      );
      await expect(
        supplyChain.connect(stranger).transferAdmin(stranger.address),
      ).to.be.revertedWith("Access denied: Caller is not System Admin");
      await expect(
        supplyChain.connect(stranger).cancelAdminTransfer(),
      ).to.be.revertedWith("Access denied: Caller is not System Admin");
    });
  });
});
