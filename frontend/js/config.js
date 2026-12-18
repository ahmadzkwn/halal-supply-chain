/**
 * Front-end configuration - the only file you normally need to edit.
 *
 * The contract ADDRESS and ABI are NOT set here: `scripts/deploy.ts` writes them to
 * frontend/contract/deployments.json and frontend/contract/HalalSupplyChain.abi.json.
 */
export const APP_CONFIG = {
  /**
   * Network the consumer page (verify.html) and the read-only dashboard use when no wallet
   * is connected. 31337 = Hardhat localhost, 11155111 = Sepolia.
   * If there is no deployment for this chain, the app falls back to any chain it has one for.
   */
  defaultChainId: 11155111,

  networks: {
    31337: {
      name: "Hardhat Localhost",
      shortName: "Localhost",
      rpcUrl: "http://127.0.0.1:8545",
      explorer: null,
      currency: { name: "Ether", symbol: "ETH", decimals: 18 },
    },
    11155111: {
      name: "Sepolia Testnet",
      shortName: "Sepolia",
      // Public read-only RPC used when no wallet is connected (consumers).
      // Replace with your own Infura/Alchemy Sepolia URL if this one is slow.
      rpcUrl: "https://ethereum-sepolia-rpc.publicnode.com",
      explorer: "https://sepolia.etherscan.io",
      currency: { name: "Sepolia Ether", symbol: "SepoliaETH", decimals: 18 },
    },
  },

  /**
   * Optional friendly names shown next to addresses, e.g.
   *   "0x70997970C51812dc3A010C7d01b50e0d17dc79C8": "PureSea Nutrition Sdn Bhd",
   * Keys are compared case-insensitively.
   */
  addressLabels: {},

  /** IPFS gateway used to open certificate files (bonus feature). */
  ipfsGateway: "https://gateway.pinata.cloud/ipfs/",

  /** Event history is read in chunks of this many blocks (public RPCs limit eth_getLogs ranges). */
  logChunkSize: 10000,
};
