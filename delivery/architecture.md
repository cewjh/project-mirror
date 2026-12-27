# Mimari

Project Mirror'ın merkezinde bir agent takımı var. Bir orchestrator ve altı departman uzmanı soruyu birlikte çözüyor: ne soracaklarına, hangi SQL'i yazacaklarına ve ne zaman duracaklarına kendileri karar veriyor. Kod ise yetkiyi, sınırları ve kaynakları garanti ediyor.

Tasarım sorularının cevapları ve elediğim alternatifler [case-study.md](case-study.md#2-sistem-tasarımı) içinde. Bu sayfa sistemin nasıl çalıştığını ve neyle kurulduğunu anlatıyor.

## 1. Agent takımı

```mermaid
flowchart TD
  Q[Yöneticinin sorusu] --> O{{Orchestrator}}
  O -- "ask_expert" --> E{{Departman uzmanları}}
  E -- "run_query" --> D[(Veritabanları ve raporlar)]
  D -- "sonuç veya hata" --> E
  E -- "görüş" --> O
  O -- "read_document" --> S[Strateji ve toplantı notları]
  O -- "show_chart" --> A[Öneri, grafikler ve kaynaklar]
```

| | Orchestrator | Altı uzman |
|---|---|---|
| **Görevi** | Soruyu bölmek, görüşleri karşılaştırmak, öneriyi yazmak | Kendi departmanının verisiyle tek bir soruyu cevaplamak |
| **Modeli** | Gemini Helium (yerelde Flash-Lite) | Gemini 3.5 Flash-Lite |
| **Gördüğü** | Soru, sohbet geçmişi, uzman cevapları, strateji ve toplantı notları | Yalnızca orchestrator'ın sorusu, kendi tablolarının açıklaması ve raporu |
| **Araçları** | `ask_expert`, `read_document`, `show_chart`, `report_hidden_data` | `run_query`, `read_document` |

Her agent bir döngüde çalışıyor: araç çağırıyor, sonuca bakıyor, yetmezse yeni bir adım atıyor. Sabit bir akış yok; aynı takım dar bir soruda tek uzmanla, bütçe sorusunda altı uzmanla çalışabiliyor.

**Özgürlük agent'ta, garanti kodda:**

| Agent karar veriyor | Kod garanti ediyor |
|---|---|
| Hangi uzmana ne sorulacağına | Kullanıcının yetkisi yoksa finans uzmanı takımda hiç yer almıyor |
| Hangi SQL'in yazılacağına | Sorgu yalnızca okuyabiliyor ve en fazla 200 satır dönüyor |
| Hata veren sorgunun nasıl düzeltileceğine | Hata mesajı agent'a geri veriliyor, her deneme ekranda görünüyor |
| Verinin nasıl yorumlanacağına | Eski veya eksik olduğu bilinen veriye uyarı kendiliğinden ekleniyor |
| Ne zaman yeterli bilgi olduğuna | Soru başına en fazla 40 model çağrısı ve 5 dakika. Sınıra yaklaşınca araçlar kapanıyor, agent elindekiyle cevap yazıyor |
| Cevapta ne yazacağına | Kaynak listesini model yazmıyor; kod, çalışan her sorguyu ve okunan her belgeyi kendisi kaydediyor |

## 2. Bir sorunun yolculuğu

Örnek: "Aralık 2026'da pazarlama bütçesini %30 artırmalı mıyız?"

1. **Yetki:** Sunucu kullanıcının rolünü okuyor ve takımı bu role göre kuruyor.
2. **Plan:** Orchestrator kararın hangi departmanlara dokunduğunu belirliyor ve şirketin yazılı eşiklerini okuyor.
3. **Paralel inceleme:** Uzmanlara aynı anda soruyor. Uzman sohbeti görmediği için her soru dönemi ve kapsamıyla eksiksiz yazılıyor.
4. **Uzman döngüsü:** Her uzman SQL'ini yazıyor, toplamları veritabanına yaptırıyor. Sonunda olguları, yorumunu, eksiklerini ve departman görüşünü ayrı ayrı bildiriyor.
5. **Birleştirme:** Orchestrator departmanlar arası hesabı yapıyor (gelir satıştan, marj finanstan, harcama pazarlamadan), sonucu eşiklerle sınıyor, çelişkileri ve karşı görüşü yazıyor.
6. **Cevap:** Adımlar ve metin ekrana canlı akıyor. Kararı yönetici veriyor.

[Örnek çıktıdaki](sample-output.md) canlı cevapta altı uzman 14 sorgu çalıştırdı, 5 belge okundu ve cevap yaklaşık 26 saniyede tamamlandı.

**Bir şey ters giderse:** Bir uzman cevap veremezse diğerleri devam ediyor ve orchestrator hangi görüşün eksik olduğunu söylüyor. Model hiç çalışmazsa hazır sorular kural tabanlı cevap alıyor.

## 3. Nerede çalışıyor?

```mermaid
flowchart LR
  B[Tarayıcı: React] --> W[Worker: oturum ve rol]
  W --> R[Durable Object: agent takımı]
  R --> G[Gemini API]
  R --> C[(Şirket verisi)]
  R --> F[(Finans verisi)]
  R --> T[Günlük ve agent izleri]
  R --> P[(Kullanıcılar ve limitler)]
  W --> P
```

- **Agent'lar neden Durable Object'te?** Bir soru canlı ölçümde 274 ms'ye kadar işlemci süresi kullandı, ücretsiz Worker'ın sınırı ise 10 ms. Yük altında denediğimde düz Worker ara sıra durdu, Durable Object hiç durmadı. Burada veri saklanmıyor, yalnızca soru çalışıyor.
- **Neden üç ayrı veritabanı?** Finans verisi ayrı durduğu için yetkisi olmayan kullanıcının sorusunda o veritabanına hiç bağlanılmıyor. Kullanıcılar ve günlük limitler de şirket verisinden ayrı.

## 4. Tech stack

| Katman | Teknoloji | Neden? |
|---|---|---|
| **Agent döngüsü** | Vercel AI SDK | Araç kullanımı, paralel çağrı ve akışlı cevap hazır geliyor. Hafif, model sağlayıcısını değiştirmek kolay |
| **Modeller** | Gemini Helium, Gemini 3.5 Flash-Lite | Zor iş güçlü modelde, dar işler ucuz modelde. Ayrıntısı [2.2'de](case-study.md#22-model-ve-teknoloji-tercihleri) |
| **Dil** | TypeScript | Agent'lar, sunucu ve ekran tek dilde |
| **Araç ve istek şemaları** | Zod | Modelin araca gönderdiği her girdi çalışmadan önce doğrulanıyor |
| **Sunucu** | Hono, Cloudflare Workers | Küçük ve hızlı; sunucu yönetmeden canlı demo |
| **Agent'ların çalıştığı yer** | Cloudflare Durable Objects | Worker'dan uzun işlemci süresi |
| **Veri** | Cloudflare D1 (SQLite) | Yaklaşık 3.600 satıra yetiyor, yerelde de aynı şekilde çalışıyor |
| **Ekran** | React, Vite | Canlı adımlar, grafikler ve açılabilen kaynaklar tek sayfada |
| **Agent testleri** | DeepEval, 20 Türkçe soru | Araç seçimini, rakamları ve yetkiyi kod puanlıyor |
| **Kod testleri** | Vitest, Playwright, Biome | Birim, güvenlik ve tarayıcı testleri, kod denetimi |
| **İzleme** | Cloudflare Workers Observability | Yanlış bir cevapta hangi agent'ın ne sorguladığı Agent Traces'te adım adım görülüyor. Canlıdaki hatalar Workers Issues'ta gruplanıyor |
| **Yayın** | GitHub Actions, Cloudflare CLI (`cf`) | Testler geçmeden canlıya çıkmıyor |
