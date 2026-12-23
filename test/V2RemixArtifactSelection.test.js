const { expect } = require("chai");
const { artifacts, ethers } = require("hardhat");

describe("V2 Remix artifact and constructor preflight", function () {
  it("keeps the exact deployable constructor arguments for all V2 contracts", async function () {
    const expected = {
      MarketFactoryV2: ["address", "address"],
      MarketDeployerV2: ["address"],
      PredictionMarketV2: ["address", "string", "uint256", "address", "address", "address"]
    };

    for (const [name, types] of Object.entries(expected)) {
      const artifact = await artifacts.readArtifact(name);
      expect(artifact.bytecode).not.to.equal("0x");
      const constructor = artifact.abi.find(item => item.type === "constructor");
      expect((constructor?.inputs || []).map(input => input.type)).to.deep.equal(types);
    }
  });

  it("distinguishes the factory ABI from the deployer interface ABI", async function () {
    const factory = await artifacts.readArtifact("MarketFactoryV2");
    const factoryFunctions = new Set(factory.abi.filter(item => item.type === "function").map(item => item.name));
    expect(factoryFunctions.has("setMarketDeployer")).to.equal(true);
    expect(factoryFunctions.has("createMarket")).to.equal(true);

    const deployerInterface = await artifacts.readArtifact("IMarketDeployerV2");
    const interfaceFunctions = new Set(deployerInterface.abi.filter(item => item.type === "function").map(item => item.name));
    expect(interfaceFunctions.has("deployMarket")).to.equal(true);
    expect(interfaceFunctions.has("setMarketDeployer")).to.equal(false);
  });

  it("creates PredictionMarketV2 through Factory + Deployer with question and deadline at market creation", async function () {
    const [admin, creator, treasury] = await ethers.getSigners();
    const Token = await ethers.getContractFactory("APMToken");
    const token = await Token.deploy(admin.address);
    await token.waitForDeployment();

    const Factory = await ethers.getContractFactory("MarketFactoryV2");
    const factory = await Factory.deploy(await token.getAddress(), treasury.address);
    await factory.waitForDeployment();

    const Deployer = await ethers.getContractFactory("MarketDeployerV2");
    const deployer = await Deployer.deploy(await factory.getAddress());
    await deployer.waitForDeployment();
    await factory.setMarketDeployer(await deployer.getAddress());

    const latest = await ethers.provider.getBlock("latest");
    const question = "Will Nigeria rice benchmark rise?";
    const deadline = latest.timestamp + 3600;
    await factory.connect(creator).createMarket(question, deadline);

    const marketAddress = await factory.allMarkets(0);
    const market = await ethers.getContractAt("PredictionMarketV2", marketAddress);
    expect(await market.question()).to.equal(question);
    expect(await market.deadline()).to.equal(deadline);
    expect(await market.token()).to.equal(await token.getAddress());
    expect(await market.factory()).to.equal(await factory.getAddress());
    expect(await market.treasury()).to.equal(treasury.address);
    expect(await market.owner()).to.equal(creator.address);
  });

  it("rejects a directly deployed market with an empty question even when addresses are valid", async function () {
    const [admin, creator, treasury] = await ethers.getSigners();
    const Token = await ethers.getContractFactory("APMToken");
    const token = await Token.deploy(admin.address);
    await token.waitForDeployment();

    const Factory = await ethers.getContractFactory("MarketFactoryV2");
    const factory = await Factory.deploy(await token.getAddress(), treasury.address);
    await factory.waitForDeployment();

    const latest = await ethers.provider.getBlock("latest");
    const Market = await ethers.getContractFactory("PredictionMarketV2");
    await expect(
      Market.deploy(
        await token.getAddress(),
        "",
        latest.timestamp + 3600,
        await factory.getAddress(),
        treasury.address,
        creator.address
      )
    ).to.be.revertedWith("Question required");
  });
});
