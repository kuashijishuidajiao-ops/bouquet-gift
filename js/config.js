/**
 * 花束共创 Demo 配置表（大容积花捧版：花捧满幅放大 + 轻松舒展容纳 20+ 枝花）
 * - wrapper: width=0.97 几乎满幅铺展，最大化花捧开口视觉面积
 * - flowers: 共 33 款花材（17 主花 / 6 配花 / 10 叶材），按“单朵主花约占开口宽 1/3.5”重新校准，彻底告别拥挤
 * - layout.slots: 三层广域扇形槽位，轻松容纳 16–24 枝花而不堆叠
 */
window.BOUQUET_CONFIG = {
  room: {
    defaultId: 'default',
  },

  // 存储模式：'auto' 在本地预览自动使用 localStorage，上线至 EdgeOne Pages 后自动切换云端 KV；也可用 ?storage=remote/local 强制覆盖
  storage: {
    mode: 'auto',
    remoteBase: '/api/bouquet',
    syncIntervalMs: 6000,
  },

  // 高清导出尺寸，比例 4:5，与页面画布一致
  canvas: {
    width: 1080,
    height: 1350,
  },

  // 星露谷风实木小酒吧昼夜双景像素背景（全屏铺满 + 支持一键切换与按现实时间自动昼夜）
  scene: {
    dayFile: 'bg_bar_day.jpg',
    nightFile: 'bg_bar_night.jpg',
    dayStartHour: 6,
    nightStartHour: 18,
  },

  // 花朵间柔和自然掩映光影（垂直于花材正面的柔和漫射光 + 对称接触 AO + 遮挡退暗 + 入袋纵深 + 昼夜联动，DOM 与导出 100% 同源）
  depthShadow: {
    enabled: true,
    // 兼容旧字段（供外部或调试参考）
    contact: { offsetX: 0, offsetY: 1.5, blur: 6.5, color: 'rgba(76, 38, 20, 0.42)' },
    ambient: { offsetX: 0, offsetY: 3.5, blur: 15, color: 'rgba(88, 48, 27, 0.22)' },
    minBrightness: 0.86,
    maxBrightness: 1.02,
    // 三套场景光影与色彩融合预设（方向 A：星露谷暖彩鲜活风，偏移量与模糊半径均以 1080px 导出画布为基准）
    presets: {
      neutral: {
        contact: { offsetX: 0, offsetY: 1.5, blur: 6.5, color: '#4c2614', alpha: 0.42 },
        cast: { offsetX: 0, offsetY: 3.5, blur: 15, color: '#58301b', alpha: 0.22 },
        wrapperCast: { offsetX: 0, offsetY: 4, blur: 19, color: '#5a3620', alpha: 0.22 },
        pocketFade: { height: 112, color: '#4e2a16', alpha: 0.42 },
        occBrightnessDrop: 0.16,
        layerBrightnessDrop: 0.04,
        baseBrightness: 1.00,
        baseContrast: 1.07,
        baseSaturation: 1.18,
        occSatDrop: 0.06,
        sepiaBase: 0,
        sepiaOcc: 0,
      },
      day: {
        contact: { offsetX: 0, offsetY: 1.5, blur: 6.5, color: '#4e2b18', alpha: 0.40 },
        cast: { offsetX: 0, offsetY: 3.5, blur: 15, color: '#5a3420', alpha: 0.21 },
        wrapperCast: { offsetX: 0, offsetY: 4, blur: 19, color: '#5a3620', alpha: 0.23 },
        pocketFade: { height: 112, color: '#4e2a16', alpha: 0.42 },
        occBrightnessDrop: 0.16,
        layerBrightnessDrop: 0.04,
        baseBrightness: 0.99,
        baseContrast: 1.09,
        baseSaturation: 1.26,
        occSatDrop: 0.06,
        sepiaBase: 0,
        sepiaOcc: 0,
        warmTintColor: 'rgba(255, 224, 176, 0.05)',
        sunGlazeAlpha: 0.09,
      },
      night: {
        contact: { offsetX: 0, offsetY: 1.5, blur: 7, color: '#2b1006', alpha: 0.54 },
        cast: { offsetX: 0, offsetY: 3.5, blur: 16, color: '#331408', alpha: 0.32 },
        wrapperCast: { offsetX: 0, offsetY: 4.5, blur: 20, color: '#2e1207', alpha: 0.35 },
        pocketFade: { height: 124, color: '#280e05', alpha: 0.54 },
        occBrightnessDrop: 0.20,
        layerBrightnessDrop: 0.05,
        baseBrightness: 0.95,
        baseContrast: 1.11,
        baseSaturation: 1.24,
        occSatDrop: 0.05,
        sepiaBase: 0,
        sepiaOcc: 0,
        warmTintColor: 'rgba(255, 198, 126, 0.14)',
        lanternRimAlpha: 0.16,
        nightVignetteAlpha: 0.16,
      },
    },
  },

  // 包装纸：满幅放大至 0.97，极大扩展视觉空间与可插花容量
  wrapper: {
    file: 'wrapper.png',
    width: 0.97,          // 相对画布宽度（1080px 下宽 1048px，高 1297px，几乎满幅舒展）
    centerY: 0.512,       // 中心点相对画布高度（顶部留 3.2% 呼吸区，底部丝带刚好落地不裁切）
    coverOffset: 0,       // 前层波浪轮廓默认竖直偏移（0 = 严格贴合实测前唇褶皱）
    lipSnapGrid: 7,       // 对齐 wrapper.png 原生像素块尺寸（~7px）保持像素风锯齿边
    lipEdgeWidth: 3,      // 前唇折边暖棕描边厚度（wrapper 原图 px）
    lipShadowHeight: 32,  // 袋口内壁接触影高度（wrapper 原图 px，增强花茎沉入袋口的暗部纵深）
    lipShadowAlpha: 82,   // 袋口接触影最大 alpha（0~255）
    // 沿 wrapper.png 深色袋口下缘与前翻折奶油纸浪花实测提取的归一化轮廓点 [x, y]
    lipContour: [
      [0.00, 0.446], [0.10, 0.446], [0.16, 0.440], [0.20, 0.432],
      [0.24, 0.432], [0.27, 0.432], [0.30, 0.444], [0.33, 0.452],
      [0.36, 0.464], [0.39, 0.474], [0.41, 0.468], [0.44, 0.456],
      [0.47, 0.468], [0.50, 0.478], [0.53, 0.490], [0.56, 0.488],
      [0.58, 0.474], [0.61, 0.464], [0.64, 0.452], [0.67, 0.438],
      [0.70, 0.432], [0.73, 0.422], [0.76, 0.416], [0.79, 0.416],
      [0.81, 0.424], [0.84, 0.440], [0.88, 0.452], [1.00, 0.452],
    ],
    // 袋口参考几何（画布归一化坐标）
    pocket: {
      openingLeft: 0.22,
      openingRight: 0.78,
      lipCenterY: 0.49,
      waistX: 0.50,
      waistY: 0.74,
    },
  },

  // 摆放与操作规则
  layout: {
    jitterX: 0.005,       // 槽位上的轻微自然随机扰动（保留手工感但不引起重叠）
    jitterY: 0.004,
    jitterAngle: 2,
    clampX: [0.05, 0.95],
    clampY: [0.05, 0.95],
    rotation: {
      min: -60,
      max: 60,
      step: 1,
      originX: 0.5,       // 旋转锚点 50% 65%（靠近花茎下部，转动更自然）
      originY: 0.65,
    },
    hitTest: {
      tapSlopPx: 6,       // 位移小于 6px 视为轻点（支持同点穿透切换重叠花朵）
      cycleRadiusPx: 20,  // 两次轻点距离在 20px 内触发重叠花朵循环切换
    },
    /**
     * 广域大容量三层花艺扇形弧面槽位（适配 0.97 满幅大花捧，轻松容纳 18–25 枝花）
     */
    slots: {
      叶材: [
        { hx: 0.23, hy: 0.25, angle: -34 },
        { hx: 0.77, hy: 0.25, angle:  34 },
        { hx: 0.36, hy: 0.20, angle: -16 },
        { hx: 0.64, hy: 0.20, angle:  16 },
        { hx: 0.18, hy: 0.33, angle: -40 },
        { hx: 0.82, hy: 0.33, angle:  40 },
        { hx: 0.50, hy: 0.18, angle:   0 },
        { hx: 0.29, hy: 0.29, angle: -24 },
        { hx: 0.71, hy: 0.29, angle:  24 },
        { hx: 0.42, hy: 0.22, angle:  -8 },
        { hx: 0.58, hy: 0.22, angle:   8 },
        { hx: 0.23, hy: 0.37, angle: -30 },
        { hx: 0.77, hy: 0.37, angle:  30 },
      ],
      配花: [
        { hx: 0.31, hy: 0.26, angle: -20 },
        { hx: 0.69, hy: 0.26, angle:  20 },
        { hx: 0.50, hy: 0.22, angle:   2 },
        { hx: 0.22, hy: 0.34, angle: -30 },
        { hx: 0.78, hy: 0.34, angle:  30 },
        { hx: 0.40, hy: 0.29, angle: -10 },
        { hx: 0.60, hy: 0.29, angle:  10 },
        { hx: 0.28, hy: 0.39, angle: -24 },
        { hx: 0.72, hy: 0.39, angle:  24 },
        { hx: 0.50, hy: 0.30, angle:  -3 },
        { hx: 0.35, hy: 0.34, angle: -14 },
        { hx: 0.65, hy: 0.34, angle:  14 },
      ],
      主花: [
        { hx: 0.50, hy: 0.365, angle:   0, isHeart: true },
        { hx: 0.34, hy: 0.375, angle: -18 },
        { hx: 0.66, hy: 0.375, angle:  18 },
        { hx: 0.40, hy: 0.275, angle: -10 },
        { hx: 0.60, hy: 0.275, angle:  10 },
        { hx: 0.23, hy: 0.395, angle: -26 },
        { hx: 0.77, hy: 0.395, angle:  26 },
        { hx: 0.50, hy: 0.435, angle:   2 },
        { hx: 0.37, hy: 0.435, angle: -14 },
        { hx: 0.63, hy: 0.435, angle:  14 },
        { hx: 0.28, hy: 0.305, angle: -22 },
        { hx: 0.72, hy: 0.305, angle:  22 },
        { hx: 0.50, hy: 0.255, angle:   0 },
        { hx: 0.42, hy: 0.375, angle:  -7 },
        { hx: 0.58, hy: 0.375, angle:   7 },
        { hx: 0.30, hy: 0.425, angle: -20 },
        { hx: 0.70, hy: 0.425, angle:  20 },
        { hx: 0.45, hy: 0.310, angle:  -4 },
      ],
    },
  },

  // 隐藏管理面板的可调范围（相对实测前唇轮廓的竖直微调）
  admin: {
    offsetMin: -0.10,
    offsetMax: 0.12,
  },

  // 底部选花栏分类顺序
  categories: ['全部', '主花', '配花', '叶材'],

  /**
   * 花材清单（共 50 款：24 主花 / 11 配花 / 15 叶材，顺序即底部选花栏顺序）
   * - baseWidth: 针对 0.97 满幅大花捧校准并整体放大 1.25 倍（视觉高度约落在 0.19~0.31 画布高）
   * - headY: 实测花头/顶部视觉重心相对图片自身高度的比例
   * - naturalLean: 素材原图自然弯曲朝向（1 = 向右，-1 = 向左，0 = 对称）
   */
  flowers: [
    // 主花（24 款）
    { id: 'rose_pink',            file: 'rose_pink.png',            name: '粉玫瑰',         category: '主花', baseWidth: 0.183, headY: 0.24, naturalLean:  1 },
    { id: 'rose_peach',           file: 'rose_peach.png',           name: '蜜桃粉玫瑰',     category: '主花', baseWidth: 0.183, headY: 0.24, naturalLean:  1 },
    { id: 'rose_apricot',         file: 'rose_apricot.png',         name: '杏色玫瑰',       category: '主花', baseWidth: 0.183, headY: 0.24, naturalLean:  1 },
    { id: 'rose_cream',           file: 'rose_cream.png',           name: '奶油白玫瑰',     category: '主花', baseWidth: 0.183, headY: 0.24, naturalLean:  1 },
    { id: 'rose_deep_pink',       file: 'rose_deep_pink.png',       name: '深粉玫瑰',       category: '主花', baseWidth: 0.183, headY: 0.24, naturalLean:  1 },
    { id: 'rose_red',             file: 'rose_red.png',             name: '复古红玫瑰',     category: '主花', baseWidth: 0.183, headY: 0.24, naturalLean:  1 },
    { id: 'rose_ice_blue',        file: 'rose_ice_blue.png',        name: '碎冰蓝玫瑰',     category: '主花', baseWidth: 0.183, headY: 0.24, naturalLean:  1 },
    { id: 'rose_caramel',         file: 'rose_caramel.png',         name: '焦糖复古玫瑰',   category: '主花', baseWidth: 0.183, headY: 0.24, naturalLean:  1 },
    { id: 'peony_blush',          file: 'peony_blush.png',          name: '粉白芍药',       category: '主花', baseWidth: 0.195, headY: 0.24, naturalLean:  1 },
    { id: 'hydrangea_blue',       file: 'hydrangea_blue.png',       name: '蓝色绣球',       category: '主花', baseWidth: 0.215, headY: 0.25, naturalLean:  1 },
    { id: 'hydrangea_lilac',      file: 'hydrangea_lilac.png',      name: '粉紫绣球',       category: '主花', baseWidth: 0.208, headY: 0.25, naturalLean:  1 },
    { id: 'ranunculus_butter',    file: 'ranunculus_butter.png',    name: '奶油洋牡丹',     category: '主花', baseWidth: 0.168, headY: 0.22, naturalLean:  0 },
    { id: 'calla_lily_white',     file: 'calla_lily_white.png',     name: '白色马蹄莲',     category: '主花', baseWidth: 0.106, headY: 0.20, naturalLean:  0 },
    { id: 'poppy_coral',          file: 'poppy_coral.png',          name: '橘粉虞美人',     category: '主花', baseWidth: 0.145, headY: 0.20, naturalLean:  0 },
    { id: 'freesia_yellow',       file: 'freesia_yellow.png',       name: '暖黄小苍兰',     category: '主花', baseWidth: 0.144, headY: 0.16, naturalLean:  0 },
    { id: 'lily_white',           file: 'lily_white.png',           name: '白百合',         category: '主花', baseWidth: 0.210, headY: 0.24, naturalLean:  1 },
    { id: 'orchid_blush',         file: 'orchid_blush.png',         name: '白粉蝴蝶兰',     category: '主花', baseWidth: 0.150, headY: 0.26, naturalLean:  1 },
    { id: 'lisianthus_lavender',  file: 'lisianthus_lavender.png',  name: '浅紫洋桔梗',     category: '主花', baseWidth: 0.188, headY: 0.23, naturalLean:  0 },
    { id: 'carnation_pink',       file: 'carnation_pink.png',       name: '粉色康乃馨',     category: '主花', baseWidth: 0.178, headY: 0.23, naturalLean:  1 },
    { id: 'tulip_peach',          file: 'tulip_peach.png',          name: '蜜桃郁金香',     category: '主花', baseWidth: 0.155, headY: 0.22, naturalLean:  0 },
    { id: 'sunflower_yellow',     file: 'sunflower_yellow.png',     name: '向日葵',         category: '主花', baseWidth: 0.208, headY: 0.25, naturalLean:  1 },
    { id: 'daisy_pink',           file: 'daisy_pink.png',           name: '粉色雏菊',       category: '主花', baseWidth: 0.170, headY: 0.25, naturalLean:  0 },
    { id: 'daisy_white',          file: 'daisy_white.png',          name: '白色雏菊',       category: '主花', baseWidth: 0.193, headY: 0.26, naturalLean:  0 },
    { id: 'bellflower_blue',      file: 'bellflower_blue.png',      name: '蓝色风铃草',     category: '主花', baseWidth: 0.185, headY: 0.26, naturalLean:  0 },

    // 配花（11 款）
    { id: 'babys_breath_white',   file: 'babys_breath_white.png',   name: '白色满天星',     category: '配花', baseWidth: 0.200, headY: 0.25, naturalLean:  1 },
    { id: 'babys_breath_pink',    file: 'babys_breath_pink.png',    name: '粉色满天星',     category: '配花', baseWidth: 0.203, headY: 0.25, naturalLean:  0 },
    { id: 'mimosa_yellow',        file: 'mimosa_yellow.png',        name: '金合欢绒球',     category: '配花', baseWidth: 0.170, headY: 0.27, naturalLean:  0 },
    { id: 'billy_ball_yellow',    file: 'billy_ball_yellow.png',    name: '黄金球',         category: '配花', baseWidth: 0.169, headY: 0.24, naturalLean: -1 },
    { id: 'sea_holly_blue',       file: 'sea_holly_blue.png',       name: '蓝刺头',         category: '配花', baseWidth: 0.179, headY: 0.27, naturalLean:  0 },
    { id: 'cotton_white',         file: 'cotton_white.png',         name: '暖白棉花枝',     category: '配花', baseWidth: 0.126, headY: 0.23, naturalLean:  0 },
    { id: 'forget_me_not_blue',   file: 'forget_me_not_blue.png',   name: '蓝勿忘我',       category: '配花', baseWidth: 0.185, headY: 0.25, naturalLean:  0 },
    { id: 'lavender_purple',      file: 'lavender_purple.png',      name: '薰衣草',         category: '配花', baseWidth: 0.158, headY: 0.28, naturalLean:  0 },
    { id: 'chamomile_white',      file: 'chamomile_white.png',      name: '洋甘菊',         category: '配花', baseWidth: 0.170, headY: 0.23, naturalLean:  0 },
    { id: 'hypericum_berry_pink', file: 'hypericum_berry_pink.png', name: '粉红火龙珠',     category: '配花', baseWidth: 0.138, headY: 0.24, naturalLean:  0 },
    { id: 'bunny_tail_cream',     file: 'bunny_tail_cream.png',     name: '奶油兔尾草',     category: '配花', baseWidth: 0.168, headY: 0.28, naturalLean:  0 },

    // 叶材（15 款）
    { id: 'dusty_miller_silver',  file: 'dusty_miller_silver.png',  name: '银叶菊·单枝',    category: '叶材', baseWidth: 0.183, headY: 0.27, naturalLean:  1 },
    { id: 'dusty_miller_02',      file: 'dusty_miller_02.png',      name: '银叶菊·双枝',    category: '叶材', baseWidth: 0.208, headY: 0.28, naturalLean: -1 },
    { id: 'dusty_miller_03',      file: 'dusty_miller_03.png',      name: '银叶菊·弯枝',    category: '叶材', baseWidth: 0.239, headY: 0.24, naturalLean: -1 },
    { id: 'eucalyptus_green_01',  file: 'eucalyptus_green_01.png',  name: '尤加利叶·单枝',  category: '叶材', baseWidth: 0.123, headY: 0.25, naturalLean:  1 },
    { id: 'eucalyptus_green_02',  file: 'eucalyptus_green_02.png',  name: '尤加利叶·双枝',  category: '叶材', baseWidth: 0.168, headY: 0.25, naturalLean: -1 },
    { id: 'eucalyptus_green_03',  file: 'eucalyptus_green_03.png',  name: '尤加利叶·直枝',  category: '叶材', baseWidth: 0.125, headY: 0.25, naturalLean:  1 },
    { id: 'eucalyptus_green_04',  file: 'eucalyptus_green_04.png',  name: '尤加利叶·垂弧枝', category: '叶材', baseWidth: 0.150, headY: 0.23, naturalLean:  1 },
    { id: 'ming_fern_01',         file: 'ming_fern_01.png',         name: '蓬莱松·一枝',    category: '叶材', baseWidth: 0.165, headY: 0.28, naturalLean:  1 },
    { id: 'ming_fern_02',         file: 'ming_fern_02.png',         name: '蓬莱松·双枝',    category: '叶材', baseWidth: 0.178, headY: 0.29, naturalLean:  0 },
    { id: 'ming_fern_03',         file: 'ming_fern_03.png',         name: '蓬莱松·弯枝',    category: '叶材', baseWidth: 0.183, headY: 0.24, naturalLean: -1 },
    { id: 'ming_fern_04',         file: 'ming_fern_04.png',         name: '蓬莱松·羽簇枝',  category: '叶材', baseWidth: 0.235, headY: 0.28, naturalLean:  0 },
    { id: 'pennycress_green_01',  file: 'pennycress_green_01.png',  name: '绿铃草·单枝',    category: '叶材', baseWidth: 0.098, headY: 0.27, naturalLean:  0 },
    { id: 'pennycress_green_02',  file: 'pennycress_green_02.png',  name: '绿铃草·茂密',    category: '叶材', baseWidth: 0.140, headY: 0.25, naturalLean:  1 },
    { id: 'pennycress_green_03',  file: 'pennycress_green_03.png',  name: '绿铃草·三枝',    category: '叶材', baseWidth: 0.113, headY: 0.27, naturalLean: -1 },
    { id: 'pennycress_green_04',  file: 'pennycress_green_04.png',  name: '绿铃草·轻垂枝',  category: '叶材', baseWidth: 0.210, headY: 0.23, naturalLean:  1 },
  ],
};
