const { expect } = require("chai");
const { artifacts, ethers } = require("hardhat");

const EIP170_MAX_RUNTIME_BYTECODE_BYTES = 24_576;

describe("EVM deployment size safety", function () {
  for (const contractName of ["MarketFactory", "PredictionMarket", "MarketFactoryV2", "PredictionMarketV2", "MarketDeployerV2"]) {
    it(`${contractName} runtime bytecode stays within the EIP-170 limit`, async function () {
      const artifact = await artifacts.readArtifact(contractName);
      const runtimeBytecodeBytes = ethers.getBytes(artifact.deployedBytecode).length;

      expect(runtimeBytecodeBytes, `${contractName} runtime bytecode size`)
        .to.be.at.most(EIP170_MAX_RUNTIME_BYTECODE_BYTES);
    });
  }
});
