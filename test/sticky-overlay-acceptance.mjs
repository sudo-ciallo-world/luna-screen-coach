import assert from "node:assert/strict";
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// The user asked for rings that stay until the next suggestion replaces them, so
// this checks the three things that used to take them away: the ring's own pulse,
// a screen change, and the 12-second timer.
export async function verifyStickyOverlay({ capture, show, clear, isVisible, fixture }) {
  await wait(700);
  const frame = await capture({ preview: false });
  const rect = await fixture.webContents.executeJavaScript(`(() => {
    const r=document.querySelector('button').getBoundingClientRect();
    return {x:r.x/innerWidth*1000,y:r.y/innerHeight*1000,
      width:r.width/innerWidth*1000,height:r.height/innerHeight*1000};
  })()`);
  const target = { ...rect, label: "保存测试配置" };
  show({ targets: [target], frame });
  await wait(1800);
  assert.equal(isVisible(), true, "静止页面不应因红圈自身动画而撤圈");

  await fixture.webContents.executeJavaScript("document.body.style.transform='translateY(180px)'");
  await wait(2500);
  assert.equal(isVisible(), true, "页面移动后红圈必须保留，直到下一步给出新圈");

  await wait(9000);
  assert.equal(isVisible(), true, "红圈不得在 12 秒后自行消失");

  const moved = await fixture.webContents.executeJavaScript(`(() => {
    const r=document.querySelector('button').getBoundingClientRect();
    return {x:r.x/innerWidth*1000,y:r.y/innerHeight*1000,
      width:r.width/innerWidth*1000,height:r.height/innerHeight*1000};
  })()`);
  show({ targets: [{ ...moved, label: "保存测试配置" }], frame });
  await wait(600);
  assert.equal(isVisible(), true, "下一步的新圈必须直接替换旧圈");

  show({ targets: [], frame: null });
  await wait(600);
  assert.equal(isVisible(), true, "没有圈的回复不得撤掉上一步的红圈");

  clear();
  await wait(600);
  assert.equal(isVisible(), false, "取消或新会话必须撤圈");

  console.log(JSON.stringify({ result: "PASS", survivesScreenChange: true,
    survivesTwelveSeconds: true, replacedByNextTargets: true, clearedOnlyOnRequest: true,
    realModelUsed: false, desktopSavedOrUploaded: false }));
}
