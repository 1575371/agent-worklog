// 服务层：对局用例编排。业务规则只在 Game 中实现，这里不重复校验，
// 以免在线 HTTP 与离线 LocalHost 的规则出现分叉。

export class GameService {
  constructor(game) {
    this.game = game;
  }

  get tick() {
    return this.game.tick;
  }

  get matchId() {
    return this.game.matchId;
  }

  snapshot() {
    return this.game.snapshot();
  }

  describeControl() {
    return this.game.describeControl();
  }

  getAiControl() {
    return this.game.getAiControl();
  }

  setAiControl(body) {
    return this.game.setAiControl(body);
  }

  getAiProfileInfo() {
    return this.game.getAiProfileInfo();
  }

  setAiProfile(body) {
    return this.game.setAiProfile(body);
  }

  executeAiCommand(body) {
    return this.game.executeAiCommand(body);
  }

  reset(options = {}) {
    return this.game.reset(options);
  }

  setPaused(paused) {
    return this.game.setPaused(paused);
  }

  setPlayerInput(keys) {
    return this.game.setPlayerInput(keys);
  }
}
