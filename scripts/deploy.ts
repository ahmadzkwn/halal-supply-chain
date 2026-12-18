/**
 * Deploys HalalSupplyChain and exports what the web front-end needs.
 *
 *   npx hardhat run scripts/deploy.ts --network localhost
 *   npx hardhat run scripts/deploy.ts --network sepolia
 *
 * Writes:
 *   frontend/contract/HalalSupplyChain.abi.json  - the contract ABI (from the compiled artifact)
 *   frontend/contract/deployments.json           - address + deploy block, one entry per chain ID
 *
 * The deploy block lets the front-end read the event history (the batch "journey")
 * starting from the block the contract was created in, instead of from block 0.
 */
import hre from "hardhat";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const CONTRACT_NAME = "HalalSupplyChain";
const outDir = path.join(hre.config.paths.root, "frontend", "contract");
const deploymentsFile = path.join(outDir, "deployments.json");
const abiFile = path.join(outDir, `${CONTRACT_NAME}.abi.json`);

const { ethers, networkName } = await hre.network.getOrCreate();
const [deployer] = await ethers.getSigners();
const { chainId } = await ethers.provider.getNetwork();

console.log(`Network   : ${networkName} (chain ID ${chainId})`);
console.log(`Deployer  : ${deployer.address}  <- becomes the System Admin`);
console.log(
  `Balance   : ${ethers.formatEther(await ethers.provider.getBalance(deployer.address))} ETH`,
);

const contract = await ethers.deployContract(CONTRACT_NAME);
const deployTx = contract.deploymentTransaction();
console.log(`Tx hash   : ${deployTx?.hash}`);
console.log("Waiting for the deployment to be mined...");

const receipt = await deployTx!.wait();
const address = await contract.getAddress();
console.log(`Deployed  : ${address} (block ${receipt!.blockNumber})`);

// ---- Export ABI + address for the front-end ------------------------------------------
await mkdir(outDir, { recursive: true });

const artifact = await hre.artifacts.readArtifact(CONTRACT_NAME);
await writeFile(abiFile, JSON.stringify(artifact.abi, null, 2) + "\n");

let deployments: Record<string, unknown> = {};
try {
  deployments = JSON.parse(await readFile(deploymentsFile, "utf8"));
} catch {
  // first deployment - file does not exist yet
}

deployments[chainId.toString()] = {
  network: networkName,
  contractName: CONTRACT_NAME,
  address,
  deployBlock: receipt!.blockNumber,
  deployTxHash: deployTx!.hash,
  admin: deployer.address,
  deployedAt: new Date().toISOString(),
};
await writeFile(deploymentsFile, JSON.stringify(deployments, null, 2) + "\n");

console.log(`\nFront-end updated:`);
console.log(`  ${path.relative(hre.config.paths.root, abiFile)}`);
console.log(`  ${path.relative(hre.config.paths.root, deploymentsFile)}`);
if (chainId === 11155111n) {
  console.log(`\nEtherscan: https://sepolia.etherscan.io/address/${address}`);
}
