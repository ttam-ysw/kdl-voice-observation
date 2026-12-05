# M009 高清 Logo 透明背景验证记录

日期：2026-09-06。

用户选择：使用此前的高清修复图，并修好透明背景。此记录只登记素材验证，不代表设计或 Demo 验收。

## 编辑目标与边界

- 本轮源图：`C:/Users/30878/.codex/generated_images/01a0676f-5986-7383-9d0e-4b6deddc42b7/exec-ee7aeb04-6dab-4492-b396-a56b34adaed0.png`。
- 源图为 1881×836 RGB，包含实际棋盘格背景；清晰度较原 324×144 透明素材提高，但不能作为透明素材直接接入。
- 使用内置 imagegen 进行两次仅去背景的定向编辑，不使用额外 API 或 CLI，未覆盖任何 M008 冻结材料。

## 两次结果

| 尝试 | 输出路径 | 结果 |
|---|---|---|
| 1 | `C:/Users/30878/.codex/generated_images/01a0729e-f053-7110-bed7-f5e316ddc1b6/exec-4e51d806-644b-4cb4-ab29-de5afbbdbe82.png` | 1881×836；PNG IHDR color type 2；8-bit RGB；无 alpha；仍含实际棋盘格 |
| 2 | `C:/Users/30878/.codex/generated_images/01a0729e-f053-7110-bed7-f5e316ddc1b6/exec-8c0cb941-b871-4b63-904b-c41a741115ce.png` | 1881×836；PNG IHDR color type 2；8-bit RGB；无 alpha；仍含实际棋盘格 |

SHA-256：

- 尝试 1：`ED718FA3BC6F929781E8DB07E364EAEE2894744216B0EDA6FDD770A390ED1C1E`
- 尝试 2：`F5F21BAF8E38D320D84DC9EEF0131EEF799F49D8818159352A9611FE2F3EDAD3`

## 内置图片编辑阶段的验证结论

内置图片编辑在这两次尝试中未输出真实透明背景。两张结果均不合格，当时没有复制为正式 `frontend/assets/kdl-logo-hd.png`，该阶段不得标记“高清透明 Logo 修复完成”。最终本机处理结果见下节。

目视核对：KNOW IT、DO IT、LOVE IT 清晰；字母外轮廓与 D 孔洞仍附有实际背景，不能通过把图片放到同色背景上来冒充透明。

后续用户明确选择了本机像素处理，使用同一原高清图确定性去背景，结果如下。

## 用户授权本机像素处理后的最终结果

- 用户明确回复：`使用本机像素处理（推荐）`。依该授权使用本机 Pillow 与 NumPy，不再调用图片生成或额外 API。
- 最终素材：`01_KDL语音观察网页/app/frontend/assets/kdl-logo-hd.png`。
- SHA-256：`f57fc31fcf679b99a9b37c910464397ae98568a9d5a87c01551455721943adad`。
- 尺寸：1881×836；PNG IHDR color type 6；8-bit RGBA；1,036,642 bytes。
- 真实 alpha 统计：717,745 像素 alpha=0，10,302 像素 alpha 在 1–254，844,469 像素 alpha=255。
- 已核对 (0,0)、(700,300)、(1332,400) 的字外区域及 D 孔洞 (1030,350) 均为 alpha=0。

处理只提取原图像素：以浅色中性背景的连通区域分离字外空间，并单独提取 D 孔洞；字内白色标语因不与这些背景连通而保留。沿轮廓约两像素范围进行去背景色与 alpha 抗锯齿处理，不重画文字、不重构字形、不修改内部光影。

确定性检查：29,996 个字内高亮白色像素全部保持原 RGB 且完全不透明；轮廓内缩两像素后的所有 RGB 与源图完全一致。深浅底合成图均已目视核对，棋盘格已消失，D 孔洞透出各自底色，白色 KNOW IT、DO IT、LOVE IT 文字及黑色外描边完整，没有可见白边。该高清修复图仍属于此前 AI 修复副本，不能称为原矢量母版恢复。

深浅底临时核对图：

- `C:/Users/30878/AppData/Local/Temp/kdl-logo-hd-qa-pum0yn3j/light.png`
- `C:/Users/30878/AppData/Local/Temp/kdl-logo-hd-qa-pum0yn3j/dark.png`

三字飞行动画可沿 x=700 与 x=1334 分离，使用全高 836；x=699、700、1333、1334 四列已逐列验证完全透明，不会截断描边。

| 字母 | 全高切片 x 范围（右界不含） | 非透明像素包围框（x0,y0,x1,y1；右下界不含） |
|---|---|---|
| K | [0,700) | [47,80,677,730) |
| D | [700,1334) | [719,22,1320,749) |
| L | [1334,1881) | [1342,13,1858,759) |

未覆盖原始 324×144 透明图片或 M008 冻结材料。此处只确认素材技术检查完成，页面消费效果与用户体验验收另行记录。

## 第一次实际提示词

```text
Use case: background-extraction.
Asset type: high-resolution existing KDL website logo, clean transparent RGBA PNG for independent moving letters.
Image 1 is the sole EDIT TARGET: the already restored high-definition KDL logo. Do not redraw or redesign this brand. Preserve all three letters exactly as supplied: identical silhouettes and full framing, green K / blue D / red L, thick dark outlines, original highlights, positions, scale, and crisp opaque white wording "KNOW IT", "DO IT", vertical "LOVE" with "IT" beneath. Keep every white text pixel opaque.
Change ONLY the background pixels. The grey-and-white checkerboard visible around the letters, between them and inside the D counter is a BAKED-IN background, not part of this artwork. Delete that background and deliver an actual transparent image with a real alpha channel. All external empty space and D's enclosed hole must have alpha = 0. Contour antialiasing may use partial alpha only on the logo edge. Do not draw a checkerboard pattern as a representation of transparency. Do not substitute solid white, grey, blue, black, a shadow, or any opaque backdrop.
Output the same wide composition (approximately 9:4; high resolution, at least the existing 1881 x 836 dimensions), with complete uncropped letters and genuinely empty alpha around and between them. Exact background extraction only; absolutely no text additions, no brand reinterpretation, no soft focus.
```

## 第二次实际提示词

```text
Background extraction edit only. Remove the checkerboard behind and inside the supplied KDL logo so the output is truly transparent. Deliver transparent PNG, RGBA, actual alpha channel, transparent outside all outlines and transparent D hole. The input checkerboard is unwanted image content, not a preview. Preserve all logo pixels, shapes, spacing, colors, black borders and opaque white KNOW IT, DO IT, LOVE IT text. Do not create or render any new checkerboard, background color, pattern, drop shadow or texture. A PNG that has only RGB channels is incorrect. The only requested change is background-to-alpha extraction.
```
