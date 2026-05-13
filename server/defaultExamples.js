const DEFAULT_PARAMS = {
  size: 'auto',
  quality: 'auto',
  output_format: 'png',
  output_compression: null,
  moderation: 'auto',
  n: 1,
}

function svgToDataUrl(svg) {
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`
}

function exampleImage(from, via, to, accent, accent2, variant) {
  const motifs = {
    street: `
      <path d="M0 420H640V260c-58-28-112-40-170-24-66 18-100 74-174 65-58-7-92-47-157-38-51 7-94 40-139 77v80Z" fill="${accent}" opacity=".30"/>
      <path d="M88 98h112v268H88zM248 132h94v234h-94zM404 80h142v286H404z" fill="#111827" opacity=".58"/>
      <path d="M112 126h20M112 170h20M112 214h20M272 164h18M272 208h18M430 112h26M430 158h26M430 204h26" stroke="${accent2}" stroke-width="10" stroke-linecap="round" opacity=".82"/>
      <path d="M118 370c70-76 178-76 246 0M340 370c44-52 119-60 176-18" stroke="${accent2}" stroke-width="12" stroke-linecap="round" fill="none" opacity=".72"/>`,
    poster: `
      <rect x="86" y="50" width="468" height="332" rx="34" fill="#fff" opacity=".90"/>
      <circle cx="225" cy="204" r="96" fill="${accent}" opacity=".90"/>
      <rect x="318" y="118" width="142" height="28" rx="14" fill="#111827" opacity=".72"/>
      <rect x="318" y="166" width="192" height="18" rx="9" fill="${accent2}" opacity=".78"/>
      <rect x="318" y="208" width="152" height="18" rx="9" fill="${accent2}" opacity=".46"/>
      <rect x="318" y="268" width="98" height="42" rx="21" fill="#111827" opacity=".82"/>`,
    storybook: `
      <path d="M87 312c50-112 138-156 221-104 73-84 194-47 247 104v77H87v-77Z" fill="#fff7ed" opacity=".90"/>
      <circle cx="454" cy="124" r="60" fill="${accent2}" opacity=".86"/>
      <path d="M136 274c34-42 84-43 119 0M282 242c46-60 120-61 166 0M198 324h254" stroke="${accent}" stroke-width="18" stroke-linecap="round" fill="none"/>
      <path d="M164 145c24 14 54 14 78 0M387 166c24 14 54 14 78 0" stroke="#7c2d12" stroke-width="10" stroke-linecap="round" fill="none" opacity=".72"/>`,
    portrait: `
      <rect x="126" y="44" width="388" height="356" rx="42" fill="#111827" opacity=".40"/>
      <circle cx="320" cy="154" r="74" fill="#fde68a"/>
      <path d="M206 390c21-96 78-142 114-142s93 46 114 142H206Z" fill="${accent}" opacity=".88"/>
      <path d="M256 137c23-54 104-68 139-7-12-74-112-92-157-28-19 27-26 61-18 93 7-24 18-43 36-58Z" fill="#111827" opacity=".84"/>
      <path d="M235 312c42 31 128 33 172 0" stroke="${accent2}" stroke-width="14" stroke-linecap="round" fill="none" opacity=".74"/>`,
    icon: `
      <rect x="116" y="72" width="180" height="180" rx="40" fill="${accent}" opacity=".90"/>
      <rect x="344" y="72" width="180" height="180" rx="40" fill="#fff" opacity=".86"/>
      <rect x="116" y="286" width="180" height="92" rx="34" fill="#fff" opacity=".86"/>
      <rect x="344" y="286" width="180" height="92" rx="34" fill="${accent2}" opacity=".90"/>
      <path d="M206 128v68M172 162h68M434 132l42 42-42 42M172 332h68M390 332h88" stroke="#111827" stroke-width="18" stroke-linecap="round" stroke-linejoin="round" opacity=".72"/>`,
    landscape: `
      <circle cx="472" cy="104" r="58" fill="${accent2}" opacity=".84"/>
      <path d="M0 398h640V246c-54-18-109-17-164 18-72 46-118 31-178-18-84-68-183-38-298 68v84Z" fill="${accent}" opacity=".48"/>
      <path d="M0 398h640V292c-88-18-149-4-202 36-72 55-138 48-197 14-72-42-150-35-241 27v29Z" fill="#111827" opacity=".35"/>
      <path d="M133 142h82v102h-82zM401 166h116v86H401zM174 101l86 64H88l86-64ZM459 124l102 76H357l102-76Z" fill="#fff" opacity=".72"/>`,
    product: `
      <ellipse cx="320" cy="348" rx="176" ry="32" fill="#111827" opacity=".18"/>
      <rect x="235" y="80" width="170" height="250" rx="42" fill="#fff" opacity=".84"/>
      <rect x="260" y="52" width="120" height="64" rx="24" fill="${accent}" opacity=".86"/>
      <path d="M270 142c34 42 66 42 100 0v112c-33 28-67 28-100 0V142Z" fill="${accent2}" opacity=".78"/>
      <path d="M210 252c-42 20-64 46-68 78M430 252c42 20 64 46 68 78" stroke="#fff" stroke-width="14" stroke-linecap="round" opacity=".60"/>`,
    space: `
      <circle cx="500" cy="102" r="48" fill="${accent2}" opacity=".88"/>
      <path d="M96 300c132-150 302-174 448-76-146 18-276 76-384 170l-64-94Z" fill="#fff" opacity=".86"/>
      <path d="M194 294c76-58 164-82 262-72-84 30-162 74-234 132l-28-60Z" fill="${accent}" opacity=".84"/>
      <path d="M91 143h.01M156 94h.01M538 306h.01M438 72h.01M314 108h.01" stroke="#fff" stroke-width="12" stroke-linecap="round" opacity=".80"/>
      <path d="M194 366c-30 33-64 47-104 42 8-38 27-68 58-91" stroke="${accent2}" stroke-width="18" stroke-linecap="round" fill="none" opacity=".82"/>`,
  }

  return svgToDataUrl(`
    <svg xmlns="http://www.w3.org/2000/svg" width="640" height="420" viewBox="0 0 640 420" role="img">
      <defs>
        <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="${from}"/>
          <stop offset="52%" stop-color="${via}"/>
          <stop offset="100%" stop-color="${to}"/>
        </linearGradient>
        <radialGradient id="glow" cx="28%" cy="12%" r="68%">
          <stop offset="0%" stop-color="#ffffff" stop-opacity=".55"/>
          <stop offset="100%" stop-color="#ffffff" stop-opacity="0"/>
        </radialGradient>
      </defs>
      <rect width="640" height="420" rx="0" fill="url(#bg)"/>
      <rect width="640" height="420" fill="url(#glow)"/>
      <g>${motifs[variant] || motifs.poster}</g>
    </svg>
  `)
}

export const DEFAULT_IMAGE_EXAMPLES = [
  {
    id: 'ex_rain_street',
    title: '赛博雨夜街角',
    prompt: '赛博朋克雨夜街角，霓虹灯反射在湿润路面上，远处有轻雾和行人剪影，电影感构图，高对比光影，细节丰富。',
    params: { ...DEFAULT_PARAMS, size: '1536x1024', quality: 'high', output_format: 'png', output_compression: null },
    imageDataUrl: exampleImage('#0f172a', '#1d4ed8', '#111827', '#06b6d4', '#f472b6', 'street'),
  },
  {
    id: 'ex_clean_poster',
    title: '极简产品海报',
    prompt: '极简科技产品海报，白色背景，一件磨砂金属耳机居中，柔和自然阴影，干净排版，高端电商视觉。',
    params: { ...DEFAULT_PARAMS, size: '1024x1536', quality: 'high', output_format: 'webp', output_compression: 88 },
    imageDataUrl: exampleImage('#f8fafc', '#dbeafe', '#f1f5f9', '#38bdf8', '#2563eb', 'poster'),
  },
  {
    id: 'ex_storybook',
    title: '水彩绘本场景',
    prompt: '温暖的水彩儿童绘本风格，森林里的小木屋和发光窗户，柔和笔触，清晨薄雾，画面治愈、层次丰富。',
    params: { ...DEFAULT_PARAMS, size: '1024x1024', quality: 'medium', output_format: 'png', output_compression: null },
    imageDataUrl: exampleImage('#fef3c7', '#bbf7d0', '#d9f99d', '#84cc16', '#f59e0b', 'storybook'),
  },
  {
    id: 'ex_cinematic_portrait',
    title: '电影感人像',
    prompt: '电影感半身人像，侧逆光，浅景深，真实皮肤纹理，背景为暖色城市灯光虚化，情绪安静克制。',
    params: { ...DEFAULT_PARAMS, size: '1024x1536', quality: 'high', output_format: 'jpeg', output_compression: 90 },
    imageDataUrl: exampleImage('#312e81', '#7c2d12', '#111827', '#fb923c', '#facc15', 'portrait'),
  },
  {
    id: 'ex_isometric_icons',
    title: '等距 3D 图标',
    prompt: '一组等距 3D 应用图标，玻璃质感和柔和投影，圆角方块、箭头、图表元素，适合 SaaS 工具界面。',
    params: { ...DEFAULT_PARAMS, size: '1024x1024', quality: 'medium', output_format: 'webp', output_compression: 86 },
    imageDataUrl: exampleImage('#ecfeff', '#e0f2fe', '#f0fdf4', '#67e8f9', '#a7f3d0', 'icon'),
  },
  {
    id: 'ex_oriental_landscape',
    title: '国风建筑远景',
    prompt: '国风建筑远景，山间亭台、云雾和松树，清雅色彩，现代数字绘画，留白充足，适合横幅封面。',
    params: { ...DEFAULT_PARAMS, size: '1536x1024', quality: 'high', output_format: 'png', output_compression: null },
    imageDataUrl: exampleImage('#ecfdf5', '#bae6fd', '#d1fae5', '#0f766e', '#f97316', 'landscape'),
  },
  {
    id: 'ex_glass_bottle',
    title: '透明玻璃香水瓶',
    prompt: '透明玻璃香水瓶产品摄影，清澈液体和高光折射，浅灰背景，柔光棚拍，商业广告级质感。',
    params: { ...DEFAULT_PARAMS, size: '1024x1536', quality: 'high', output_format: 'jpeg', output_compression: 92 },
    imageDataUrl: exampleImage('#f8fafc', '#e0e7ff', '#f5f3ff', '#a78bfa', '#60a5fa', 'product'),
  },
  {
    id: 'ex_retro_spacecraft',
    title: '复古科幻飞船',
    prompt: '复古科幻飞船掠过巨大行星，胶片颗粒感，橙蓝互补色，宏大空间尺度，经典科幻插画封面风格。',
    params: { ...DEFAULT_PARAMS, size: '1536x1024', quality: 'high', output_format: 'webp', output_compression: 84 },
    imageDataUrl: exampleImage('#111827', '#4338ca', '#0f172a', '#f97316', '#22d3ee', 'space'),
  },
]
