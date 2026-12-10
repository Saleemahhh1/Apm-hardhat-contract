const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("Market-scoped pause-only keeper authorization", function () {
  async function deployFixture() {
    const [admin, creator, trader, keeper, outsider, treasury] = await ethers.getSigners();

    const Token = await ethers.getContractFactory("APMToken");
    const token = await Token.deploy(admin.address);
    await token.waitForDeployment();

    const Factory = await ethers.getContractFactory("MarketFactory");
    const factory = await Factory.deploy(await token.getAddress(), treasury.address);
    await factory.waitForDeployment();

    const creationFee = ethers.parseUnits("100", 18);
    await token.transfer(creator.address, ethers.parseUnits("1000", 18));
    await token.connect(creator).approve(await factory.getAddress(), creationFee * 2n);

    const latest = await ethers.provider.getBlock("latest");
    const deadline = latest.timestamp + 3600;

    await factory.connect(creator).createMarket("Futures market A", deadline, 0);
    const marketAAddress = await factory.allMarkets(0);
    const marketA = await ethers.getContractAt("PredictionMarket", marketAAddress);

    return {
      admin, creator, trader, keeper, outsider, treasury,
      token, factory, marketA, marketAAddress, deadline
    };
  }

  async function createSecondMarket(factory, creator, deadline) {
    await factory.connect(creator).createMarket("Futures market B", deadline, 0);
    const address = await factory.allMarkets(1);
    return ethers.getContractAt("PredictionMarket", address);
  }

  it("lets only the factory owner grant and revoke a keeper for a known market", async function () {
    const { admin, creator, keeper, factory, marketA, marketAAddress } = await deployFixture();

    await expect(factory.connect(admin).setMarketKeeper(marketAAddress, keeper.address, true))
      .to.emit(factory, "MarketKeeperAuthorizationUpdated")
      .withArgs(marketAAddress, keeper.address, true, admin.address);
    expect(await factory.isMarketKeeper(marketAAddress, keeper.address)).to.equal(true);

    await expect(factory.connect(admin).setMarketKeeper(marketAAddress, keeper.address, false))
      .to.emit(factory, "MarketKeeperAuthorizationUpdated")
      .withArgs(marketAAddress, keeper.address, false, admin.address);
    expect(await factory.isMarketKeeper(marketAAddress, keeper.address)).to.equal(false);

    await expect(factory.connect(creator).setMarketKeeper(marketAAddress, keeper.address, true))
      .to.be.reverted;
    await expect(factory.connect(admin).setMarketKeeper(marketAAddress, ethers.ZeroAddress, true))
      .to.be.revertedWith("Keeper zero");
    await expect(factory.connect(admin).setMarketKeeper(creator.address, keeper.address, true))
      .to.be.revertedWith("Unknown market");
    await expect(factory.connect(admin).setMarketKeeper(marketAAddress, keeper.address, false))
      .to.be.revertedWith("Keeper status unchanged");
    expect(await marketA.tradingPaused()).to.equal(false);
  });

  it("allows an authorized keeper to pause only the market it was assigned", async function () {
    const { admin, creator, keeper, factory, marketA, marketAAddress, deadline } = await deployFixture();
    const marketB = await createSecondMarket(factory, creator, deadline);
    const marketBAddress = await marketB.getAddress();

    await factory.connect(admin).setMarketKeeper(marketAAddress, keeper.address, true);
    await factory.connect(keeper).setMarketTradingPaused(marketAAddress, true);

    expect(await marketA.tradingPaused()).to.equal(true);
    expect(await marketB.tradingPaused()).to.equal(false);
    await expect(
      factory.connect(keeper).setMarketTradingPaused(marketBAddress, true)
    ).to.be.revertedWith("Not authorized");
  });

  it("never allows a keeper to resume, even when authorized for that market", async function () {
    const { admin, keeper, factory, marketA, marketAAddress } = await deployFixture();
    await factory.connect(admin).setMarketKeeper(marketAAddress, keeper.address, true);
    await factory.connect(keeper).setMarketTradingPaused(marketAAddress, true);

    await expect(
      factory.connect(keeper).setMarketTradingPaused(marketAAddress, false)
    ).to.be.revertedWith("Only factory owner can resume");
    expect(await marketA.tradingPaused()).to.equal(true);
  });

  it("revokes keeper pause authority immediately while preserving factory-owner resume", async function () {
    const { admin, keeper, factory, marketA, marketAAddress } = await deployFixture();
    await factory.connect(admin).setMarketKeeper(marketAAddress, keeper.address, true);
    await factory.connect(keeper).setMarketTradingPaused(marketAAddress, true);

    await factory.connect(admin).setMarketTradingPaused(marketAAddress, false);
    await factory.connect(admin).setMarketKeeper(marketAAddress, keeper.address, false);

    await expect(
      factory.connect(keeper).setMarketTradingPaused(marketAAddress, true)
    ).to.be.revertedWith("Not authorized");
    expect(await marketA.tradingPaused()).to.equal(false);
  });

  it("does not grant keepers resolution, treasury, or fee administration authority", async function () {
    const { admin, keeper, factory, marketAAddress } = await deployFixture();
    await factory.connect(admin).setMarketKeeper(marketAAddress, keeper.address, true);

    await expect(factory.connect(keeper).resolveMarket(marketAAddress, 1))
      .to.be.revertedWith("Not authorized");
    await expect(factory.connect(keeper).setTreasury(keeper.address))
      .to.be.reverted;
    await expect(factory.connect(keeper).setDefaultFee(100))
      .to.be.reverted;
    expect(await factory.owner()).to.equal(admin.address);
  });
});
