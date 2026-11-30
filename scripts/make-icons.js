// Gera os ícones do app (PWA e lojas) a partir de um único desenho em SVG.
// Uso: node scripts/make-icons.js   (usa o Chrome do Playwright, ou CHROME_PATH)
// O desenho fica dentro do círculo central de 80%, então o mesmo serve de ícone "maskable"
// (Android recorta em círculo, gota etc.).
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const OUT = path.join(__dirname, '..', 'public', 'icons');

function svg({ rounded }) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <radialGradient id="bg" cx="50%" cy="20%" r="85%">
      <stop offset="0" stop-color="#2a4b7a"/><stop offset="1" stop-color="#0f1b2d"/>
    </radialGradient>
  </defs>
  <rect width="512" height="512" ${rounded ? 'rx="112"' : ''} fill="url(#bg)"/>
  <g transform="translate(0 14)">
  <g fill="#e8b64c">
    <path d="M250 236c-38-22-88-27-134-15v146c46-12 96-7 134 15z"/>
    <path d="M262 236c38-22 88-27 134-15v146c-46-12-96-7-134 15z"/>
  </g>
  <g fill="none" stroke="#0f1b2d" stroke-width="7" stroke-linecap="round" opacity=".35">
    <path d="M146 262c30-5 60-2 84 8M146 292c30-5 60-2 84 8M146 322c30-5 60-2 84 8"/>
    <path d="M366 262c-30-5-60-2-84 8M366 292c-30-5-60-2-84 8M366 322c-30-5-60-2-84 8"/>
  </g>
  </g>
  <g fill="#f3efe6">
    <path d="M220 122a36 36 0 1 1 52 32c-11 6-16 13-16 24v4" fill="none" stroke="#f3efe6" stroke-width="22" stroke-linecap="round"/>
    <circle cx="256" cy="215" r="13"/>
  </g>
</svg>`;
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'icon.svg'), svg({ rounded: true }));
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  const page = await browser.newPage();
  const shots = [
    ['icon-192.png', 192, true],
    ['icon-512.png', 512, true],
    ['maskable-512.png', 512, false],
    ['apple-touch-icon.png', 180, false], // o iOS arredonda sozinho
  ];
  for (const [file, size, rounded] of shots) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${svg({ rounded })}`);
    await page.screenshot({ path: path.join(OUT, file), omitBackground: true });
  }
  await browser.close();
  console.log('ícones gerados em public/icons');
})();
