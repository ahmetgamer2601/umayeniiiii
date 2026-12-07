// GitHub gizli değişkeninden (GEMINI_API_KEY) www/ai-config.js dosyasını yazar. Anahtar depoda tutulmaz.
import { writeFileSync, mkdirSync } from 'node:fs';
const key = (process.env.GEMINI_API_KEY || '').trim();
mkdirSync('www', { recursive: true });
writeFileSync('www/ai-config.js', 'window.UMAY_AI = ' + JSON.stringify({ key }) + ';\n');
console.log(key ? 'Yapay zeka anahtarı yazıldı (uzunluk ' + key.length + ')' : 'UYARI: GEMINI_API_KEY boş; yapay zeka kapalı olacak');
