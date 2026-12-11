// Deploys the Phase 5 V2 factory and its dedicated market deployer.
// This script does not run automatically and does not deploy to production.
// Example: npx hardhat run Scripts/deploy_market_factory_v2.js --network bscTestnet

const { ethers } = require("hardhat");

const EXPECTED_CHAIN_ID = 97n; // BNB Smart Chain Testnet. Mainnet deployment requires a separate reviewed script.

function requireAddress(value, name) {
  if (!value || !ethers.isAddress(value) || value === ethers.ZeroAddress) {
    throw new Error(`${name} must be a valid non-zero address.`);
  }
  return value;
}

async function main() {
  const [deployerAccount] = await ethers.getSigners();
  const tokenAddress = requireAddress(process.env.APM_TOKEN_ADDRESS, "APM_TOKEN_ADDRESS");
  const treasuryAddress = requireAddress(process.env.APM_TREASURY_ADDRESS, "APM_TREASURY_ADDRESS");

  const network = await ethers.provider.getNetwork();
  if (network.chainId !== EXPECTED_CHAIN_ID) {
    throw new Error(
      `Wrong network: expected BNB Smart Chain Testnet (chain ID ${EXPECTED_CHAIN_ID}), received chain ID ${network.chainId}.`
    );
  }

  console.log("Verified network: BNB Smart Chain Testnet (chain ID 97)");
  console.log("Deployer account:", deployerAccount.address);

  const token = await ethers.getContractAt("APMToken", tokenAddress);
  const tokenDecimals = await token.decimals();
  if (tokenDecimals !== 18n) throw new Error("The configured APM token must use 18 decimals.");

  const Factory = await ethers.getContractFactory("MarketFactoryV2");
  const factory = await Factory.deploy(tokenAddress, treasuryAddress);
  await factory.waitForDeployment();
  const factoryAddress = await factory.getAddress();

  const MarketDeployer = await ethers.getContractFactory("MarketDeployerV2");
  const marketDeployer = await MarketDeployer.deploy(factoryAddress);
  await marketDeployer.waitForDeployment();
  const marketDeployerAddress = await marketDeployer.getAddress();

  const linkTx = await factory.setMarketDeployer(marketDeployerAddress);
  const linkReceipt = await linkTx.wait();
  if (!linkReceipt || linkReceipt.status !== 1) {
    throw new Error("Factory/deployer linking transaction was not confirmed.");
  }

  const linkedDeployer = await factory.marketDeployer();
  if (linkedDeployer.toLowerCase() !== marketDeployerAddress.toLowerCase()) {
    throw new Error("Factory did not retain the expected market deployer.");
  }

  console.log("MarketFactoryV2:", factoryAddress);
  console.log("MarketDeployerV2:", marketDeployerAddress);
  console.log("APM token:", tokenAddress);
  console.log("Treasury:", treasuryAddress);
  console.log("Deployment and one-time deployer linking verified.");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
