# M008 v4｜Logo修复过程与未完成项

- 模式：内置 imagegen 图片编辑，基于用户明确要求修复小字与边框。
- 原始素材：`source/R004-KDL团队Logo-透明背景.png`，324×144，真实透明PNG，SHA-256 `225e09df683ae42b6065b7171125ab48dce2f756c4b81a4956ef52efa4a7c095`。原图保留不覆盖。
- 第一轮输出：`C:/Users/30878/.codex/generated_images/01a0676f-5986-7383-9d0e-4b6deddc42b7/exec-56dc5019-9673-4caa-a86a-71d86f68803e.png`。
- 第二轮输出：`C:/Users/30878/.codex/generated_images/01a0676f-5986-7383-9d0e-4b6deddc42b7/exec-ee7aeb04-6dab-4492-b396-a56b34adaed0.png`。
- 两轮输出均为1881×836、RGB三通道、hasAlpha=false。放大查看白色KNOW IT／DO IT／LOVE IT和大字母边框更清楚，但棋盘格是实际像素，不是真透明；因此两张都未选为页面正式素材。
- AI重建存在笔画、光影和边框形状与原图不完全一致的限制，不能称为原矢量母版恢复。
- 已向用户询问是否同意改用本地图片处理去除棋盘格。在用户明确选择前，不使用本地算法或第三方API编辑背景。V4布局预览仍用原始透明Logo，并显式标注。
- 待修复副本真正具备alpha且目视核对边缘、白字、D孔洞和品牌相似度后，才能接入完整V4并重新发起设计确认。

## 第一轮实际提示词

```text
Use case: precise-object-edit.
Asset type: faithful high-resolution restoration of the user's existing KDL team logo, transparent PNG for a website.
Input image 1 is the ONLY edit target: the original 324x144 transparent logo. It has three playful thick dimensional outlined letters: green K leaning slightly right, blue D in its existing tilt, red L, with dark black/charcoal outlines and existing subtle highlights. Restore this exact logo, not a redesign.
Primary request: substantially improve low-resolution edge quality and restore precise readable white small lettering. K's diagonal white wording is exactly "KNOW IT"; D's upper slanted white wording is exactly "DO IT"; L's upright stem reads L then O then V then E vertically, and below these the exact word "IT", as the original. These spell the phrase "LOVE IT". Render every character accurately: K N O W [space] I T; D O [space] I T; L O V E [space] I T. No other writing.
Repair jagged/blurred dark borders with smooth clean edge geometry while keeping their original widths, silhouettes and offsets proportional to the source. Preserve the original green/blue/red fills, internal gradient highlights, positions, all letter proportions and original layout. No new icons, frames, embellishments, slogan outside the letters or typography redesign.
Output a clean high-resolution image preferably 2304x1024 (same 9:4 canvas as source), subject occupying the same proportional canvas area. Crucial: genuinely transparent RGBA background, including D's inner hole and all gaps. Do not paint a blue background, white background, grey background or checkerboard. Any hidden blue RGB behind alpha in the original is NOT a design background. Only restore the three original colored letters, outlines and their original white small text. Keep all edges fully in frame. This is fidelity restoration, not a new brand.
```

## 第二轮实际提示词

```text
Use case: background-extraction. Image 1 is the EDIT TARGET, an already restored KDL logo. Keep the three letters, their positions, outlines, exact colors, highlights and all white wording ("KNOW IT", "DO IT", vertically "LOVE" then "IT") unchanged. Change ONLY the background: the grey/white checkerboard in this input is BAKED INTO THE PIXELS and must be removed. Output a genuinely transparent PNG with an actual alpha channel, no painted checkerboard and no solid background. The grey/white tiles around and BETWEEN the letters and inside the D hole must all become actual 0-alpha transparent pixels. Do not replace them with another visible background. Preserve the opaque white lettering on the colored letters. Preserve smooth anti-aliased colored contours and dark black outlines. This is alpha extraction only, not another redesign. Match the input wide 9:4 aspect and full framing.
```

