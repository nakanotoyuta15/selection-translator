# 划词翻译 · 毛玻璃

A minimal Chrome / Edge extension that shows a frosted-glass translation card right above the text you select.
No build step, no tracking, no bundled API keys.

选中网页上的任意文字，松手后选区上方就会出现一张半透明的毛玻璃卡片，直接显示译文。左侧有一个小小的「关」按钮，可随时停用。

![明亮模式](docs/preview-light.png)
<img width="532" height="894" alt="image" src="https://github.com/user-attachments/assets/9ba613e2-86e8-407f-82b4-ad183c5359e3" />
<img width="267" height="562" alt="image" src="https://github.com/user-attachments/assets/3f442fe8-69ca-4e61-bb4d-e0d2a2f5eda4" />



## 功能

- **划词即译**：选中文字松手即出译文，译文框跟随选区定位，靠近屏幕边缘时自动避让。
- **毛玻璃浮层**：使用 Shadow DOM 隔离，不会被网页自身样式干扰。
- **一键停用**：「关」按钮随手点，之后可在设置面板重新开启。
- **四种翻译引擎**：Google、MyMemory、微软、百度，随时切换。
- **语言互译**：自动检测源语言，11 种语言任意互译。
- **主题**：设置面板支持跟随系统 / 明亮 / 暗黑。
- **零构建**：原生 HTML/CSS/JS，加载文件夹即可运行。

## 翻译引擎

| 引擎 | 是否需要配置 | 说明 |
|---|---|---|
| Google 翻译 | 否 | 免费接口，需要能访问 `translate.googleapis.com` |
| MyMemory | 否 | 国内一般可直连，每日约 5000 词免费额度 |
| 微软翻译 | 是 | 需要 Azure Translator 的密钥和区域，F0 免费层额度较大 |
| 百度翻译 | 是 | 需要百度翻译开放平台的 APPID 和密钥，标准版每月约 5 万字符 |

> 本仓库**不包含任何密钥**。微软和百科（百度）的凭据需要使用者自己申请并填在设置面板里；密钥只保存在浏览器扩展存储中。

### 申请密钥

**Azure 微软翻译**

1. 登录 [Azure 门户](https://portal.azure.com/)，搜索并创建「Translator」资源。
2. 定价层选择 **F0（免费）**。
3. 在资源的「密钥和终结点」页复制 KEY 1 和区域（例如 `eastasia`、`japaneast`）。
4. 填进插件设置面板。

**百度翻译**

1. 打开 [百度翻译开放平台](https://fanyi-api.baidu.com/)，登录并申请「通用翻译 API」。
2. 完成实名认证。
3. 在控制台的应用列表中获取 **APPID** 和 **密钥**。
4. 填进插件设置面板。

## 安装

1. 下载本仓库：点击右上角 **Code → Download ZIP**，或 `git clone`。
2. 解压得到 `selection-translator` 文件夹（如果你改过文件夹名，以实际为准）。
3. Chrome 打开 `chrome://extensions`，打开右上角「开发者模式」。
4. 点「加载已解压的扩展程序」，选中该文件夹。
5. 点工具栏拼图图标，把「划词翻译」固定到工具栏。

Edge：打开 `edge://extensions`，开启「开发人员模式」，点「加载解压缩的扩展」并选择文件夹。

> 更新代码后，在扩展管理页点该扩展的「刷新」按钮，再刷新已打开的网页。

## 使用

- 选中文字，松手，译文出现在选区上方。
- 点译文框左侧的「关」即可停用；在设置面板重新打开开关即可恢复。
- 点页面空白处或按 `Esc` 收起译文框。
- 设置面板可切换引擎、语言方向、面板外观。

选中文字上限 1500 个字符，长文本会自动分段翻译。

## 支持的语言

简体中文、繁体中文、英语、日语、韩语、法语、德语、西班牙语、俄语、乌克兰语、阿拉伯语，共 11 种；源语言另支持「自动检测」。

> 百度翻译不支持乌克兰语；MyMemory 也不支持。遇到不支持的语言时，插件会提示或自动换用其他引擎（若可用）。

## 隐私

- 你选中的文字会发送给**你选择的翻译服务**（Google / MyMemory / 微软 / 百度），仅用于翻译。
- 微软 / 百度的密钥保存在浏览器扩展存储（`chrome.storage.sync`）中；如果开启浏览器同步，会随账号同步。
- 插件不收集统计数据，不包含分析代码，不向作者上传任何内容。

## 项目结构

```
selection-translator/
├── manifest.json     扩展声明（Manifest V3）
├── shared.js         共享设置、语言表、分段逻辑
├── md5.js            百度翻译签名所需的 MD5 实现
├── background.js     后台：调用各翻译引擎
├── content.js        页面：监听选区、绘制毛玻璃译文框
├── popup.html        设置面板
├── popup.css
├── popup.js
├── icons/            图标 16 / 32 / 48 / 128
└── docs/             README 截图
```

## 开发

没有构建步骤，也没有依赖。修改文件后：

1. 在 `chrome://extensions` 点扩展的「刷新」；
2. 刷新测试页面；
3. 设置面板里的「测试连接」可以快速验证当前引擎是否可用。

## 许可证

本项目基于 [Apache License 2.0](LICENSE) 开源。

## 免责声明

翻译结果由第三方服务提供，仅供参考。请遵守所使用翻译服务的使用条款。
