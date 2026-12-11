const { expect } = require("chai");
const { ethers, network } = require("hardhat");

describe("V1 legacy market regression", function () {
  async function deployFixture(feeBps = 1000) {
    const [admin, creator, alice, bob, outsider, treasury] = await ethers.getSigners();

    const Token = await ethers.getContractFactory("APMToken");
    const token = await Token.deploy(admin.address);
    await token.waitForDeployment();

    const Factory = await ethers.getContractFactory("MarketFactory");
    const factory = await Factory.deploy(await token.getAddress(), treasury.address);
    await factory.waitForDeployment();

    const creationFee = ethers.parseEther("100");
    const stake = ethers.parseEther("100");
    for (const user of [creator, alice, bob]) {
      await token.transfer(user.address, ethers.parseEther("1000"));
    }

    await token.connect(creator).approve(await factory.getAddress(), creationFee);
    const latest = await ethers.provider.getBlock("latest");
    const deadline = latest.timestamp + 3600;
    await factory.connect(creator).createMarket("Will the crop benchmark rise?", deadline, feeBps);

    const marketAddress = await factory.allMarkets(0);
    const market = await ethers.getContractAt("PredictionMarket", marketAddress);

    return { admin, creator, alice, bob, outsider, treasury, token, factory, market, marketAddress, deadline, creationFee, stake };
  }

  async function placeBet(token, market, user, choice, amount) {
    await token.connect(user).approve(await market.getAddress(), amount);
    return market.connect(user).placeBet(choice, amount);
  }

  async function resolveAtDeadline(factory, market, resolver, deadline, outcome = 1) {
    await network.provider.send("evm_setNextBlockTimestamp", [deadline]);
    await network.provider.send("evm_mine");
    return factory.connect(resolver).resolveMarket(await market.getAddress(), outcome);
  }

  it("preserves the 100 APM V1 creation fee and sends it to Treasury", async function () {
    const { creator, treasury, token, factory, creationFee } = await deployFixture();
    expect(await token.balanceOf(treasury.address)).to.equal(creationFee);
    expect(await token.balanceOf(await factory.getAddress())).to.equal(0);
    expect(await factory.getMarketCount()).to.equal(1);
    expect(await factory.isMarket(await factory.allMarkets(0))).to.equal(true);
    expect(await factory.getUserMarkets(creator.address)).to.deep.equal([await factory.allMarkets(0)]);
  });

  it("preserves the configured V1 feeBps calculation on profit, not principal", async function () {
    const { creator, alice, bob, treasury, token, factory, market, deadline, stake, creationFee } = await deployFixture(1000);
    await placeBet(token, market, alice, 1, stake);
    await placeBet(token, market, bob, 2, stake);
    await resolveAtDeadline(factory, market, creator, deadline, 1);

    const aliceBefore = await token.balanceOf(alice.address);
    await expect(market.connect(alice).claim())
      .to.emit(market, "RewardClaimed")
      .withArgs(alice.address, stake, stake, ethers.parseEther("10"), ethers.parseEther("190"));

    expect(await token.balanceOf(alice.address)).to.equal(aliceBefore + ethers.parseEther("190"));
    expect(await token.balanceOf(treasury.address)).to.equal(creationFee + ethers.parseEther("10"));
    expect(await market.totalFeesCollected()).to.equal(ethers.parseEther("10"));
    await expect(market.connect(alice).claim()).to.be.revertedWith("Already claimed");
  });

  it("preserves free principal refunds when the selected outcome has no winners", async function () {
    const { creator, alice, treasury, token, factory, market, deadline, stake, creationFee } = await deployFixture();
    await placeBet(token, market, alice, 2, stake);
    await resolveAtDeadline(factory, market, creator, deadline, 1);

    expect(await market.refundMode()).to.equal(true);
    const before = await token.balanceOf(alice.address);
    await expect(market.connect(alice).claim())
      .to.emit(market, "RefundClaimed")
      .withArgs(alice.address, stake);
    expect(await token.balanceOf(alice.address)).to.equal(before + stake);
    expect(await token.balanceOf(treasury.address)).to.equal(creationFee);
    expect(await market.totalRefunded()).to.equal(stake);
  });

  it("rejects invalid outcomes and unauthorized resolution", async function () {
    const { creator, outsider, factory, market, deadline } = await deployFixture();
    await network.provider.send("evm_setNextBlockTimestamp", [deadline]);
    await network.provider.send("evm_mine");
    await expect(factory.connect(outsider).resolveMarket(await market.getAddress(), 1))
      .to.be.revertedWith("Not authorized");
    await expect(factory.connect(creator).resolveMarket(await market.getAddress(), 3))
      .to.be.revertedWith("Invalid winning choice");
  });

  it("preserves the betting cutoff and rejects invalid bet choices", async function () {
    const { alice, token, market, deadline, stake } = await deployFixture();
    await expect(placeBet(token, market, alice, 3, stake)).to.be.revertedWith("Invalid choice");
    await network.provider.send("evm_setNextBlockTimestamp", [deadline]);
    await network.provider.send("evm_mine");
    await expect(placeBet(token, market, alice, 1, stake)).to.be.revertedWith("Betting closed");
  });

  it("keeps the V1 fee cap enforced by the factory", async function () {
    const { creator, factory } = await deployFixture();
    const latest = await ethers.provider.getBlock("latest");
    await expect(factory.connect(creator).createMarket("Invalid fee", latest.timestamp + 3600, 1001))
      .to.be.revertedWith("Fee exceeds maximum");
  });
});
