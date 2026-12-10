require("@nomicfoundation/hardhat-toolbox");
require("dotenv").config();

const deployerKey = process.env.DEPLOYER_KEY;

module.exports = {
  solidity: "0.8.20",
  paths: {
    sources: "./contract"
  },
  networks: {
    bscTestnet: {
      url: "https://data-seed-prebsc-1-s1.binance.org:8545/",
      accounts: deployerKey ? [deployerKey] : []
    },
    bscMainnet: {
      url: "https://bsc-dataseed.binance.org/",
      accounts: deployerKey ? [deployerKey] : []
    }
  }
};
