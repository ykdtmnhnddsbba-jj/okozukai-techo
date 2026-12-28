// サーバー（Cloudflare Worker）の場所。名前や金額はここに書かない
window.OKOZUKAI_API = ['localhost', '127.0.0.1'].includes(location.hostname)
  ? 'http://localhost:8787'
  : 'https://okozukai-techo.ykdtm-home.workers.dev';
