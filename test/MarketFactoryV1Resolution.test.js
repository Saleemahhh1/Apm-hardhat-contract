const { expect } = require("chai");
const { ethers, network } = require("hardhat");

describe("V1 MarketFactory resolution authority", function () {
  async function deployFixture() {
    const [factoryOwner, creator, participant, outsider, treasury] = await ethers.getSigners();

    const Token = await ethers.getContractFactory("APMToken");
    const token = await Token.deploy(factoryOwner.address);
    await token.waitForDeployment();

    const Factory = await ethers.getContractFactory("MarketFactory");
    const factory = await Factory.deploy(await token.getAddress(), treasury.address);
    await factory.waitForDeployment();

    const creationFee = await factory.CREATION_FEE();
    await token.transfer(creator.address, creationFee);
    await token.connect(creator).approve(await factory.getAddress(), creationFee);

    const latest = await ethers.provider.getBlock("latest");
    const deadline = latest.timestamp + 3600;
    await factory.connect(creator).createMarket(
      "Will the APM agricultural benchmark rise?",
      deadline,
      0
    );

    const marketAddress = await factory.allMarkets(0);
    const market = await ethers.getContractAt("PredictionMarket", marketAddress);

    return { factoryOwner, creator, participant, outsider, treasury, token, factory, market, deadline };
  }

  async function movePastDeadline(deadline) {
    await network.provider.send("evm_setNextBlockTimestamp", [deadline]);
    await network.provider.send("evm_mine");
  }

  it("records the creator as market owner without granting resolution authority", async function () {
    const { factoryOwner, creator, factory, market } = await deployFixture();

    expect(await market.owner()).to.equal(creator.address);
    expect(await factory.owner()).to.equal(factoryOwner.address);
    expect(await market.factory()).to.equal(await factory.getAddress());
  });

  it("rejects the market creator and participants from resolving", async function () {
    const { creator, participant, factory, market, deadline } = await deployFixture();
    await movePastDeadline(deadline);

    await expect(factory.connect(creator).resolveMarket(await market.getAddress(), 1))
      .to.be.revertedWith("Only factory owner can resolve");
    await expect(factory.connect(participant).resolveMarket(await market.getAddress(), 1))
      .to.be.revertedWith("Only factory owner can resolve");
  });

  it("allows only the Factory Owner to finalize a valid outcome after the deadline", async function () {
    const { factoryOwner, outsider, factory, market, deadline } = await deployFixture();
    await movePastDeadline(deadline);

    await expect(factory.connect(outsider).resolveMarket(await market.getAddress(), 1))
      .to.be.revertedWith("Only factory owner can resolve");

    await expect(factory.connect(factoryOwner).resolveMarket(await market.getAddress(), 1))
      .to.emit(factory, "MarketResolved")
      .withArgs(await market.getAddress(), 1, factoryOwner.address);

    expect(await market.resolved()).to.equal(true);
    expect(await market.winningChoice()).to.equal(1);
  });

  it("does not allow the creator to bypass the factory through the market contract", async function () {
    const { creator, market, deadline } = await deployFixture();
    await movePastDeadline(deadline);

    await expect(market.connect(creator).setResult(1))
      .to.be.revertedWith("Only factory");
  });
});
