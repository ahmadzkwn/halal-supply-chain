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
});
