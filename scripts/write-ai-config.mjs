// GitHub gizli değişkenlerinden (GEMINI_API_KEY, GROQ_API_KEY) www/ai-config.js dosyasını yazar. Anahtarlar depoda tutulmaz.
import { writeFileSync, mkdirSync } from 'node:fs';
const key = (process.env.GEMINI_API_KEY || '').trim();
const groq = (process.env.GROQ_API_KEY || '').trim();
mkdirSync('www', { recursive: true });
writeFileSync('www/ai-config.js', 'window.UMAY_AI = ' + JSON.stringify({ key, groq }) + ';\n');
console.log(key ? 'Gemini anahtarı yazıldı (uzunluk ' + key.length + ')' : 'UYARI: GEMINI_API_KEY boş');
console.log(groq ? 'Groq anahtarı yazıldı (uzunluk ' + groq.length + ')' : 'Groq anahtarı yok (isteğe bağlı, hızlı mod kapalı)');
