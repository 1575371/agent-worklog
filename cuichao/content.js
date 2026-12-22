/* Cuic的站点 — 内容数据源。新增作品只需追加到 entries。 */
window.SITE = {
  site: {
    name: "Cuic的站点",
    tagline: "把喜欢的东西，留在这里。",
    edition: "VOL. 01",
    established: "2026"
  },
  music: {
    src: "music/pachelbel-canon-in-d.mp3",
    title: "Pachelbel — Canon in D Major",
    artist: "Kevin MacLeod (incompetech.com)",
    license: "CC BY 3.0",
    licenseUrl: "https://creativecommons.org/licenses/by/3.0/",
    source: "https://commons.wikimedia.org/wiki/File:Canon_in_D_Major_(ISRC_USUAN1100301).mp3"
  },
  nav: [
    { id: "home", label: "首页", en: "HOME" },
    { id: "works", label: "作品", en: "WORKS" },
    { id: "archive", label: "档案", en: "ARCHIVE" },
    { id: "about", label: "关于", en: "ABOUT" }
  ],
  about: {
    title: "关于这座小站",
    lead: "这里是一间安静的个人档案室，收藏做过的作品、写下的记录，以及那些值得再回头看一次的瞬间。",
    paragraphs: [
      "Cuic的站点没有宏大的主题。它只是把零散的创作收拢起来，让它们拥有自己的编号、日期与位置。",
      "你可以沿着作品慢慢浏览，也可以从档案中按年份或标签寻找。所有作品都在站内直接打开。"
    ],
    points: ["作品与实验", "过程与记录", "学习与收藏"]
  },
  entries: [
    {
      id: "agent-worklog",
      title: "Agent 工作档案",
      subtitle: "协作记录与成效归档",
      summary: "一份关于 AI Agent 协作的在线工作档案，记录使用 Trae 与 DeepSeek Harness 完成的工作与成效。",
      description: "以档案的方式记录人与智能体共同完成的工作。页面内可直接编辑，内容自动保存在当前浏览器，也可以导出备份。",
      date: "2026-10-18",
      category: "工作档案",
      tags: ["AI Agent", "Trae", "DeepSeek", "工作方法"],
      image: "assets/agent-slide.webp",
      alt: "层叠的旧纸档案与几何绘图，呈现 Agent 工作档案的封面",
      embed: "https://1575371.github.io/agent-worklog/"
    },
    {
      id: "mlp-bootcamp",
      title: "神经网络训练营",
      subtitle: "MLP 闯关游戏",
      summary: "把多层感知机的训练过程做成五个关卡，从权重、学习率到梯度方向，亲手训练一个学会 XOR 的网络。",
      description: "一场可以亲手操作的神经网络实验。通过五个渐进式关卡理解前向传播、反向传播与决策边界，把抽象概念变成可见的过程。",
      date: "2026-11-18",
      category: "交互实验",
      tags: ["MLP", "XOR", "反向传播", "游戏化学习"],
      image: "assets/mlp-slide.webp",
      alt: "橙色发光节点构成的多层神经网络线框",
      embed: "https://1575371.github.io/learning/"
    },
    {
      id: "ai-battle-experience",
      title: "AI对抗式游戏体验",
      subtitle: "像素装甲 · 双坦对决",
      summary: "一场可以直接在浏览器里玩的双坦对战：玩家用键盘操控赤焰，内置程序 AI 驾驶苍蓝自动应战。",
      description: "完整游戏原型，包含三种地形、三张地图、60Hz 对战循环、本地存档与对手预设切换。无需安装或登录，打开即玩；离线单文件版也能完整对战。",
      date: "2026-12-22",
      category: "交互实验",
      tags: ["AI对战", "游戏", "离线可玩", "Canvas"],
      image: "assets/ai-battle-slide.webp",
      alt: "深炭黑底与锈橙细线绘制的双坦对称技术图谱，中央为河流与桥梁，呼应档案室视觉风格",
      embed: "https://1575371.github.io/agent-worklog/tank-arena/public/offline.html"
    }
  ]
};
