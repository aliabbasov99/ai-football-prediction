# Deployment Bələdçisi

## Memarlıq

Hər iki komponent Vercel-də yaşayır; MongoDB Atlas xaricdədir.

```
[İstifadəçi] → Vercel (Next.js frontend,  frontend/)
                     ↓ /api/*  →  BACKEND_URL
               Vercel (Express API + crawler-lar,  server/)
                     ↓
               MongoDB Atlas
```

- **Backend**: Express + TypeScript (`server/`) — Vercel `@vercel/node` ilə
- **Crawler-lar**: Express-in içində, `wreq-js` TLS fingerprint ilə. Ayrı
  proses, ayrı xidmət, Selenium və ya Chrome yoxdur.
- **Frontend**: Next.js 16 (`frontend/`) — ayrı Vercel layihəsi
- **Telegram Bot**: `telegram-bot/` ayrıca işləyir, API-yə `API_BASE_URL` ilə
  bağlanır (Vercel-da deyil, öz hostunda)

Vercel-də `server/vercel.json` bütün `/api/*` sorğularını `src/index.ts`-ə
yönləndirir və hər 12 saatda bir (`0 */12 * * *`) cron ilə pipeline-ı işə
salır. `functions` blokunda `maxDuration: 300` — crawl daha uzun davam edə bilər.

---

## 1. MongoDB (Atlas)

1. https://www.mongodb.com/atlas — qeydiyyatdan keç
2. **Free cluster** yarat
3. **Database Access** → istifadəçi adı + güclü şifrə yarat
4. **Network Access** → Vercel-dən gələn IP-lər dynamic-dir, ona görə
   `0.0.0.0/0` əlavə et. Şifrə güclü olmalıdır, çünki bu, DB-ni internətə
   açır.
5. **Connect** → `mongodb+srv://user:pass@cluster.mongodb.net/?retryWrites=true&w=majority`

---

## 2. Backend (Express) → Vercel

```bash
# 1. Repo-ya push et (backend artıq `server/` qovluğundadır və commit edilib)

# 2. Vercel → Add New Project → repo-nu seç

# 3. Root Directory: server
#    Framework Preset: Other
#    Build Command:  (boş burax)
#    Output Directory: (boş burax)

# 4. Environment Variables
```

| Var | Dəyər |
|-----|-------|
| `MONGODB_URL` | `mongodb+srv://user:pass@cluster.mongodb.net/?retryWrites=true&w=majority` |
| `MONGO_DB` | `football_prediction` |
| `JWT_SECRET_KEY` | uzun təsadüfi sətir (yayımlanmış fallback var, istehsalda dəyiş) |
| `JWT_EXPIRE_HOURS` | `24` |
| `BOT_SECRET` | `qolqol-bot-secret-2024` |
| `CORS_ORIGIN` | frontend-in domeni, və ya `*` |

### Addımlar

1. ✅ Atlas cluster yarat, `MONGODB_URL`-i yaz
2. ✅ `server/`-i Vercel-ə bağla
3. ✅ Dəyişənləri əlavə et, deploy et
4. ✅ `https://<backend-domain>/api/health` → `{ "status": "ok" }`

### Lokal

```bash
cd server
npm install
copy .env.example .env       # və ya öz məlumatlarınla yaz
npm run dev                  # http://localhost:7999
```

### Qeydlər

- `JWT_SECRET_KEY` təyin edilməyəndə kod repo-da yayımlanmış bir fallback
  işlədir. İstehsalda mütləq dəyiş.
- `IMPERSONATE_BROWSER` / `IMPERSONATE_OS` dəyişənləri ilə wreq-js hansı
  brauzer/OS imzasını təqlid edəcəyini sezmək olar (default: `chrome` /
  `windows`).
- `SCRAPER_PROXY_URL` yalnız hələ də proxy tələb edən mənbə varsa lazımdır.
  Hazırda belə mənbə yoxdur.

---

## 3. Frontend → Vercel

```bash
# Vercel → Add New Project → eyni repo
# Root Directory: frontend
# Build: next build
# Output: .next
```

Environment variable:

| Var | Dəyər |
|-----|-------|
| `BACKEND_URL` | `https://<backend-domain>` |

`next.config.ts` `/api/:path*`-i `${BACKEND_URL}/api/:path*`-ə yönləndirir.
Bu dəyişən təyin edilməyəsə default `http://127.0.0.1:7999`-dir, yəni Vercel-də
frontend API-ni tapa bilmir.

### Lokal

```bash
cd frontend
npm install
npm run dev                  # http://localhost:3000
```

Backend `BACKEND_URL` təyin edilmədən localhost-ə bağlanır, ona görə lokal
üçün heç nə qurmmağa ehtiyac yoxdur.

---

## 4. Telegram Bot

`telegram-bot/` Vercel-də deyil, öz hostunda işləyir. `bot.py` faylında
`API_BASE_URL` dəyərini backend-in real URL-i ilə dəyiş:

```python
API_BASE_URL = "https://<backend-domain>"   # localhost:7999 deyil
```

---

## 5. Tam Yoxlama Siyahısı

| Komponent | Harada | Port |
|-----------|--------|------|
| MongoDB Atlas | Cloud | 27017 |
| Express Backend | Vercel | 443 (HTTPS) |
| Next.js Frontend | Vercel | 443 (HTTPS) |
| Telegram Bot | öz hostu | — |

### Addımlar

1. ✅ Atlas cluster yarat, `MONGODB_URL`-i `.env`-ə yaz
2. ✅ `server/`-i Vercel-ə deploy et
3. ✅ `BACKEND_URL`-i frontend layihəsinə yaz
4. ✅ `frontend/`-i Vercel-ə deploy et
5. ✅ Bot-u işə sal
6. ✅ Yoxla: `/api/health` → `ok`, frontend açılır, məlumatlar gəlir

### Crawl-i əl ilə işə salmaq

Vercel cron-u 12 saatda bir işləyir. Dərhal lazım deyilsə admin panelindən
başlatmaq olar: `POST /api/admin/scrape-start` — göndərilən `toggles`
massivi hansı mənbələrin işləyəcəyini göstərir. Vəziyyət
`GET /api/admin/status-live`, log isə `log` sahəsindədir.

> Crawl in-process gedir və event loop-u bloklayır, ona görə Vercel-də
> `maxDuration` nə qədər böyükdürsə, bir o qədər mənbə yığılır.
