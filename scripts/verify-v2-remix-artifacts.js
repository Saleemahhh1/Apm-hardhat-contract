const { artifacts } = require("hardhat");

const expected = {
  MarketFactoryV2: [
    ["address", "tokenAddress"],
    ["address", "treasuryAddress"]
  ],
  MarketDeployerV2: [
    ["address", "factoryAddress"]
  ],
  PredictionMarketV2: [
    ["address", "tokenAddress"],
    ["string", "marketQuestion"],
    ["uint256", "marketDeadline"],
    ["address", "factoryAddress"],
    ["address", "treasuryAddress"],
    ["address", "marketOwner"]
  ]
};

function signature(inputs) {
  return (inputs || []).map(({ type, name }) => [type, name]);
}

async function main() {
  for (const [contractName, expectedInputs] of Object.entries(expected)) {
    const artifact = await artifacts.readArtifact(contractName);
    if (!artifact.bytecode || artifact.bytecode === "0x") {
      throw new Error(contractName + " has no deployable bytecode.");
    }
    const constructor = artifact.abi.find(item => item.type === "constructor");
    const actual = signature(constructor?.inputs);
    if (JSON.stringify(actual) !== JSON.stringify(expectedInputs)) {
      throw new Error(
        contractName + " constructor ABI mismatch. Expected " +
        JSON.stringify(expectedInputs) + " but received " + JSON.stringify(actual)
      );
    }
    console.log(contractName + ": correct deployable artifact; constructor " + JSON.stringify(actual));
  }

  const factory = await artifacts.readArtifact("MarketFactoryV2");
  const factoryFunctions = new Set(factory.abi.filter(item => item.type === "function").map(item => item.name));
  for (const name of ["setMarketDeployer", "createMarket", "marketDeployer", "token", "treasury"]) {
    if (!factoryFunctions.has(name)) throw new Error("MarketFactoryV2 artifact is missing " + name);
  }

  const deployerInterface = await artifacts.readArtifact("IMarketDeployerV2");
  const interfaceFunctions = new Set(deployerInterface.abi.filter(item => item.type === "function").map(item => item.name));
  if (interfaceFunctions.has("setMarketDeployer")) {
    throw new Error("Interface artifact must not be used as the MarketFactoryV2 ABI.");
  }
  console.log("IMarketDeployerV2 is interface-only; do not attach its ABI to a deployed Factory.");
  console.log("MarketFactoryV2 exposes setMarketDeployer(address) and createMarket(string,uint256).");
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
