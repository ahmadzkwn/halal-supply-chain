import hardhatToolboxMochaEthersPlugin from "@nomicfoundation/hardhat-toolbox-mocha-ethers";
import { configVariable, defineConfig } from "hardhat/config";

/**
 * Hardhat 3 configuration for the Halal Supply Chain Tracking dApp.
 *
 * Networks
 *  - hardhat   : in-process simulated chain used by `npx hardhat test`
 *  - localhost : `npx hardhat node` (http://127.0.0.1:8545, chain ID 31337) - built in, no config needed
 *  - sepolia   : Ethereum Sepolia testnet (chain ID 11155111)
 *
 * Secrets for Sepolia are never written in this file. Set them once with the keystore:
 *   npx hardhat keystore set SEPOLIA_RPC_URL
 *   npx hardhat keystore set SEPOLIA_PRIVATE_KEY
 *   npx hardhat keystore set ETHERSCAN_API_KEY      (optional, only for `hardhat verify`)
 * or export them as environment variables with the same names.
 */
export default defineConfig({
  plugins: [hardhatToolboxMochaEthersPlugin],
  solidity: {
    profiles: {
      // The optimizer keeps the contract under Ethereum's 24 KB code-size limit (EIP-170).
      // Without it, the full contract (with role revocation and admin handover) cannot be deployed.
      default: {
        version: "0.8.28",
        settings: {
          optimizer: { enabled: true, runs: 200 },
        },
      },
      production: {
        version: "0.8.28",
        settings: {
          optimizer: { enabled: true, runs: 200 },
        },
      },
    },
  },
  networks: {
    hardhatMainnet: {
      type: "edr-simulated",
      chainType: "l1",
    },
    sepolia: {
      type: "http",
      chainType: "l1",
      url: configVariable("SEPOLIA_RPC_URL"),
      accounts: [configVariable("SEPOLIA_PRIVATE_KEY")],
    },
  },
  verify: {
    etherscan: {
      apiKey: configVariable("ETHERSCAN_API_KEY"),
    },
  },
});
