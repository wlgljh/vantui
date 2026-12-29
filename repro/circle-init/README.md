# Circle 画布初始化复现

这里是 [AntmJS/vantui #633](https://github.com/AntmJS/vantui/issues/633) 相关补丁的独立验证材料。测试使用源码中的 Circle，挂载 React 18 组件，对比首次测量成功和稍后才拿到有效画布的结果。

## 复跑

在当前验证分支根目录，用 Node.js 24 和 npm 执行以下命令。安装和测试都只涉及 `repro/circle-init`。默认读取同一个工作区的 `packages/vantui/src/circle/index.tsx`。

```sh
cd repro/circle-init
npm ci --ignore-scripts --no-audit --no-fund
npm test
```

也可以从这个目录用 `node circle.cjs /path/to/circle/index.tsx` 测另一个版本。脚本会执行指定组件的源码，请只用自己核对过的文件。在这里运行以下命令可比较上游基线。最后一条命令预期失败，复现旧行为。

```sh
git show a5818d35bdf6a0fcd8139c1bfe1c19b54029c267:packages/vantui/src/circle/index.tsx > before.tsx
node circle.cjs before.tsx
```

Windows PowerShell 5.1 的 `>` 默认使用 UTF-16。该环境下请改用 `git show --output=before.tsx a5818d35bdf6a0fcd8139c1bfe1c19b54029c267:packages/vantui/src/circle/index.tsx`。

## 结果和边界

本机用 Node 24.14.1 测得以下结果。基线失败数包含多种相同根因的输入。

| 源码 | 通过 | 失败 | 跳过 |
| --- | ---: | ---: | ---: |
| 上游 `a5818d3` | 5 | 27 | 0 |
| 修复后 | 32 | 0 | 0 |

- 24 项测试覆盖首次成功、空节点、暂时没有尺寸、拿不到 2D 上下文、更新参数、重挂载、卸载与其他平台分支。查询立即回调时，四个查询时点分别为 100、200、400、800 毫秒。实际回调等待时间另计，不并发查询。
- 8 项绘制测试使用 `@napi-rs/canvas` 1.2.1。对 0%、30%、57.5%、100% 四种进度分别测顺时针和逆时针。对照组在第一次查询时拿到有效节点，实验组依次返回空节点、零尺寸、零尺寸、有效节点。两组最终 300 × 300 画布的 RGBA 字节应完全一致，并独立检查圆环着色与方向。使用固定版本是因为较早的 0.1.80 在本机单独绘制从 −π/2 开始的顺时针整圆时也会丢失该圆。
- 组件由真实 React 测试渲染器挂载。Taro 选择器、平台组件、定时器和上下文接口由测试替身控制。未连接微信真机。只有在有限重试内拿到可用节点才会恢复绘制，永久隐藏、跨组件选择器不可达仍需单独处理。

## 真机核对建议

1. 在微信小程序内放一组长列表，末尾插入 `<Circle value={30} strokeWidth={12} clockwise={false} />`。分别查看节点首次命中时和布局较慢时的圆环。
2. 在查询未返回前退出，再进入页面。确认上一次回调不会修改新页面，当前圆环最终显示到 30%。
3. 一直隐藏画布时，检查是否在最多四次查询后停止。原页面如果仍有空白，记录四次查询返回的节点与尺寸即可，无需上传业务数据。

测试与说明由 Codex 辅助完成。该分支仅供复验，组件 PR 没有引入这些测试依赖。
