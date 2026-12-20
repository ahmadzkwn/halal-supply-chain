/**
 * LOCAL DEMO HELPER - registers Hardhat test accounts as stakeholders so you can start
 * demonstrating straight away. (On Sepolia, register real wallets from the
 * front-end's "System Admin" tab instead.)
 *
 *   npx hardhat run scripts/register-demo-roles.ts --network localhost
 *
 * Account #0 = System Admin (the deployer)
 * Account #1 = Producer         Account #2 = Halal Authority (JAKIM)
 * Account #3 = Distributor      Account #4 = Retailer
 * Account #5 = no role (use it to show that the contract rejects unauthorised calls)
 *
 * Import these accounts into MetaMask with the private keys printed by `npx hardhat node`.
 */
import hre from "hardhat";
import { readFile } from "node:fs/promises";
import path from "node:path";

const { ethers } = await hre.network.getOrCreate();
const { chainId } = await ethers.provider.getNetwork();

const deploymentsFile = path.join(hre.config.paths.root, "frontend", "contract", "deployments.json");
const deployments = JSON.parse(await readFile(deploymentsFile, "utf8"));
const deployment = deployments[chainId.toString()];
if (!deployment) {
  throw new Error(`No deployment for chain ${chainId}. Run scripts/deploy.ts on this network first.`);
}

const [admin, producer, authority, distributor, retailer, noRole] = await ethers.getSigners();
const supplyChain = await ethers.getContractAt("HalalSupplyChain", deployment.address, admin);

// [label, address, already registered?, register]. The contract rejects duplicate
// registrations, so roles that are already in place are skipped (safe to run twice).
const plan = [
  ["Producer", producer.address, () => supplyChain.producers(producer.address), () => supplyChain.registerProducer(producer.address)],
  ["Halal Authority", authority.address, () => supplyChain.halalAuthorities(authority.address), () => supplyChain.registerHalalAuthority(authority.address)],
  ["Distributor", distributor.address, () => supplyChain.distributors(distributor.address), () => supplyChain.registerDistributor(distributor.address)],
  ["Retailer", retailer.address, () => supplyChain.retailers(retailer.address), () => supplyChain.registerRetailer(retailer.address)],
] as const;

console.log(`Contract ${deployment.address} on chain ${chainId}\n`);
console.log(`#0  System Admin     ${admin.address}`);
for (const [i, [role, address, isRegistered, register]] of plan.entries()) {
  if (await isRegistered()) {
    console.log(`#${i + 1}  ${role.padEnd(16)} ${address}  (already registered)`);
    continue;
  }
  const tx = await register();
  await tx.wait();
  console.log(`#${i + 1}  ${role.padEnd(16)} ${address}`);
}
console.log(`#5  (no role)        ${noRole.address}`);
console.log("\nRoles registered. Import these accounts into MetaMask to act as each stakeholder.");
