# Project Mirror: Aday Çalışması

**Aday:** Semih Işık | **Kod:** [GitHub](https://github.com/cewjh/project-mirror) ([kurulum](../README.md)) | **Örnek çıktı:** [sample-output.md](sample-output.md) | **Mimari:** [architecture.md](architecture.md) | **Canlı demo:** https://project-mirror.cewjh-i.workers.dev (erişim kodu ayrıca iletilir)

Project Mirror, yönetimin sorularını şirket verileriyle cevaplayan çok agent'lı bir karar destek sistemi. Bir orchestrator soruyu altı departman uzmanına dağıtıyor, uzmanlar kendi verilerini sorguluyor, orchestrator görüşleri karşılaştırıp kaynaklarıyla tek bir öneri yazıyor. Kararı yönetici veriyor.

**"Bütçeyi %30 artırmalı mıyız?" sorusuna kısa cevabım:** Hayır. Önce mevcut bütçenin kârlı satışa dönüşmesini sağlamak gerekiyor. Gerekçesi 1. bölümde.

**İçindekiler:** [1. Problemin tanımı](#1-problemin-tanımı) · [2. Sistem tasarımı](#2-sistem-tasarımı) · [3. Çalışan prototip](#3-çalışan-prototip) · [4. Eleştirel değerlendirme](#4-eleştirel-değerlendirme) · [5. Notlar](#5-notlar)

---

## 1. Problemin tanımı

### 1.1 Asıl karar nedir?

Yönetim bütçeyi %30 artırıp artırmayacağını soruyor. Asıl karar ise **paranın kârlı satışa dönüşecek şekilde nasıl kullanılacağı.**

| | Eylül | Kasım |
|---|---|---|
| Reklam harcaması | 2,00M TL | 2,41M TL |
| Lead (potansiyel müşteri) | 10.003 | 15.031 |
| Gerçekleşen satış | 1.202 | 1.198 |
| Pazarlama sonrası katkı (hedef en az %10) | %18,4 | %9,75 |
| Satış ekibinin doluluğu | %63 | %95 |
| 4 saat içinde ilk yanıt (hedef %90) | %91,7 | %70,6 |
| Sosyal medyadan gelen yeni müşterilerde ilk 7 günde ders tamamlama | %66 | %52 (1-23 Kasım) |

Lead %50 arttı, satış artmadı. Ucuz ama çoğu niteliksiz lead'ler satış ekibini dolduruyor; bu yüzden iyi lead'ler de muhtemelen geç aranıp kaçıyor. Fiyat ve rakip kaynaklı kayıplar da sürüyor. Bu zincir düzelmeden eklenecek para sorunu büyütebilir. Sosyal medyadan gelip satın alanlar da ilk hafta daha az ders tamamlıyor; diğer kanallarda belirgin bir düşüş yok. Bunun nedeni henüz araştırılmadı.

**Ön görüşüm: bütçeyi artırmak yerine yeniden planlamak.**

- **Kârlılık:** %30 artışın kârlılık hedefini tutturması için satışın da yaklaşık %30, yani ayda 360 kadar artması gerekiyor. Eylül'den Kasım'a harcama %20 arttı, satış artmadı.
- **Kapasite:** Para bugünkü gibi dağıtılırsa gelecek lead sayısı ekibin kapasitesini yaklaşık %23 aşıyor.
- **Nakit:** Bazı müşteriler taksitle ödüyor. Yeni satışların parası Aralık'ta girmezse kasa, 5 milyon TL'lik güvenlik sınırının 311 bin TL altına iniyor.
- **Bütçeyi aynen sürdürmek de yeterli olmayabilir:** Gelir Kasım'daki gibi kalırsa katkı %9,86'da, hedefin biraz altında kalıyor.

**İlk adım olarak ne yapardım?**

1. **Hızlı Form harcamasını yarıya indirirdim.** Lead'deki artışın ve ucuzlamanın kaynağı, 1 Ekim'de Meta ve TikTok'ta başlayan bu form. Tahminime göre masrafını çıkarmıyor: Kasım'da yaklaşık 140 satış getirdi, başabaş için 203 gerekiyordu. Harcama yarıya inince tahminen 70 satış azalır, ama katkı yaklaşık %12'ye çıkar ve ekibin doluluğu %76'ya iner. Doluluğun aynı olduğu Ekim'de lead'lerin %84'üne 4 saat içinde dönülüyordu. 140 bir tahmin, çünkü formun satışı ayrı kaydedilmiyor; gerçek sayı %50 fazla olsa bile kârlılık hedefi tutuyor ve kasa sınırın üstünde kalıyor.
2. **Arama sırasını kişinin isteğine göre belirlerdim.** Sosyal medyada satın almayanlardaki artışın %95'i iki nedenden geliyor: kişiye ulaşılamaması ve kişinin yalnızca bilgi almak istemesi. Forma "Beni arayın" ve "Önce bilgi gönderin" seçeneklerini eklerdim. İlk grup öncelikli aranır, diğerine bilgi hemen gider ve ekip boşaldıkça o da aranır. Böylece kimse elenmez.
3. **Boşalan parayı Aralık'ta harcamazdım.** Eylül'den sonra eklenen para hiçbir kanalda belirgin satış artışı getirmedi. Ekip rahatladıktan sonra küçük bir kısmını diğer kanallarda denerdim.

**Sonucu nasıl izlerdim?** Ay sonunda pazarlama sonrası katkıyı ve yanıt süresini Kasım'la karşılaştırırdım. İkisi de iyileşirse devam eder, katkı azalırsa eski dağılıma dönerdim. Katkı azalmadan yalnızca biri iyileşirse bir ay daha izlerdim, çünkü hızlı dönüşün satışa yansıması zaman alabilir.

**Bu görüşü ne değiştirir?** Hızlı Form'un gerçek satışının ölçülmesi veya Kasım sonunda görüşmesi süren 2.594 kişinin beklenenden iyi sonuçlanması.

### 1.2 Bu karar için hangi bilgilere ihtiyaç var?

| Gerekli bilgi | Neden? | Elimizde var mı? |
|---|---|---|
| Reklam harcaması ve getirdiği gerçek satış | Para satışa dönüşmüyorsa artırmanın anlamı yok | Kısmen: satış kanal bazında var, platform ve kampanya bazında yok |
| Lead kalitesi ve satın almama nedenleri | Sorunun kaynağını bilmeden para doğru yere konamaz | Kısmen: görüşmesi süren 2.594 kişinin sonucu ve ulaşılamama nedeni belli değil |
| Pazarlama sonrası katkı | Şirket kârlı büyümek istiyor, eşik net gelirin %10'u | Var, kanal kârlılığı yaklaşık |
| Kasa, beklenen giriş ve çıkışlar | Artış kasayı 5 milyon TL'lik sınırın altına indirebilir | Kısmen: ek satışların parasının ne zaman geleceği yok |
| Satış ekibinin kapasitesi ve yanıt süresi | Zamanında aranmayan kişi vazgeçebilir | Var, fazla mesainin maliyeti yok |
| Yeni müşterilerin ders tamamlama, iade ve destek kayıtları | Satış sayısı, müşterinin üründen yararlandığını göstermez | Var |
| Ölçüm değişiklikleri ve teknik sorunlar | Farklı yöntemle ölçülmüş bir rakam yanlış karara götürür | Var |
| Şirketin hedefleri, kuralları ve karar sahipleri | Öneri kurallara uymalı ve doğru kişiye gitmeli | Var |
| Ek bütçenin hangi reklamlara harcanacağı | Aynı para farklı reklamda farklı sonuç verir | Yok |
| Önceki bütçe artışlarının ve Aralık aylarının sonuçları | Ek paranın ne getireceğini tahmin etmek için | Çok az: Nisan'daki artışa dair kısa bir toplantı notu |

### 1.3 Hangi bilgiler eksik, hangi varsayımları yaptım?

**Kararı değiştirebilecek eksikler**

| Eksik bilgi | Varsayımım | Neden? |
|---|---|---|
| Ek paranın hangi reklamlara gideceği | Bugünkü gibi dağıtılacak | Pazarlamanın önerisinde dağılım yok |
| Platform ve kampanya bazında satış | Kanal toplamlarını kullandım. Hızlı Form için tahmin yaptım: diğer sosyal medya reklamları %9 satışa dönmeye devam etti, kalan satış formdan geldi | Hızlı Form'dan önceki dört ayda bu oran hep %9 civarındaydı |
| Ek reklamın kaç satış getireceği | Tahmin vermedim, hedef için kaç satış gerektiğini hesapladım | Geçmiş artışların etkisi ölçülmemiş |
| Yeni satışların parasının ne zaman gireceği | Aralık'ta ek para girmeyecek | Satışların bir kısmı taksitli, temkinli davrandım |
| Görüşmesi süren 2.594 kişinin kararı | Satış saymadım, belirsiz bıraktım | Kaçının alacağını gösteren veri yok |
| Aralık'ın Kasım'dan farkı | Lead maliyeti (160 TL) ve gelir aynı kalacak | Geçen yılın verisi yok; Kasım'daki indirim haftası nedeniyle Aralık farklı çıkabilir |

**Hesapları yaklaşık yapan eksikler**

| Eksik bilgi | Varsayımım |
|---|---|
| Pazarlama bütçesinin tam kapsamı | Yalnızca reklam ve iş ortaklığı ödemeleri; Kasım'daki pazarlama ödemesi reklam harcamasına eşit |
| Her kanalın kâr oranı | Hepsinde şirketin ortalama oranı, %60 |
| Fazla mesainin maliyeti | Fazla mesaiyi çözüm saymadım; kapasiteyi en fazla %5 artırıyor |
| Aranacak kişileri sıralayacak aracın etkisi | Aralık'a katmadım; 18 Ocak'ta çıkması planlanıyor, beklenen %15 artış denenmemiş |
| Müşterinin uzun vadeli değeri | Aylık kazanca baktım, şirketin hedefi de aylık |
| Satın alan kişinin hangi ay lead olduğu | Aynı ayın satışını aynı ayın lead'ine böldüm, şirketin tanımı da bu |
| Kişilere neden ulaşılamadığı | Hepsini yanlış numara saymadım |
| Bilgi isteyenlerin kaçının sonradan aldığı | İkna edilebileceklerini kabul ettim, kimseyi elemedim |
| Sosyal medyadan gelenlerin neden daha az ders tamamladığı ve Kasım'daki teknik gecikmenin satışa etkisi | Kesin neden gibi göstermedim |

**Çelişen bilgilerde neye güvendim?**

- **Satışta şirketin kendi kaydına.** Kasım'da reklam platformu 1.707, şirketin kaydı 1.198 satış gösteriyor. Platform aynı satışı birden fazla kanalda sayabiliyor ve Ekim'de sayma kuralını genişletti.
- **Eski ve yeni bilgi çelişince güncel olana.** Ekip doluluğu %65 değil %95, kasa sınırı 4 değil 5 milyon TL.
- **Departman görüşlerinde rakamlara.** Pazarlama artış, finans sabit bütçe istiyor, operasyon ek hacmi riskli buluyor. Kârlılık, kasa ve kapasite birlikte hesaplanınca yeniden planlamak daha doğru göründü.

### 1.4 Yönetime hangi soruları sorardım?

1. **Bu artışla neyi hedefliyorsunuz, işe yaradığını nasıl anlayacağız?** Pazarlama lead sayısına, finans gerçekleşen satışa bakıyor.
2. **Ek 720 bin TL hangi reklamlara harcanacak?** Aynı para Google aramaya veya Hızlı Form'a gittiğinde sonuç farklı olur.
3. **Ek satışların parası Aralık'ta kasaya girer mi?** Girmezse kasanın geçici olarak güvenlik sınırının 311 bin TL altına inmesini kabul eder misiniz?
4. **Ekip zaten doluyken ek lead'leri kim arayacak?** Ayda yaklaşık 19.500 lead bekliyorum, ekip en fazla 15.800 arayabiliyor. Ek para tamamen Google aramaya gitse bile kapasite aşılıyor. Yeni kadro Aralık'a yetişmiyor; fazla mesai yaklaşık 800 lead'lik yer açıyor, maliyeti ne olur?
5. **Artıştan önce mevcut paranın dağılımını değiştirmeyi dener misiniz?** Örneğin Hızlı Form'un payı bir ay azaltılabilir; yanlış çıkarsa geri dönmek kolay.
6. **Aralık, Kasım'a benzer bir ay mı?** Kasım'da indirim haftası vardı. Aralık'ta da planlanıyor mu, geçen yıl nasıldı?
7. **Her satışın hangi reklamdan geldiğini ve kişinin başta ne istediğini kaydedebilir miyiz?** Bu kayıt olmadan hangi kampanyanın kazandırdığını bilemeyiz.

### 1.5 Yapay zeka hangi işleri üstlenmeli, hangilerini üstlenmemeli?

| Üstlenmeli | Neden? |
|---|---|
| Bütün departmanların verisini birlikte değerlendirmek | Her departman sorunun yalnızca kendi tarafını görüyor |
| Çelişen ve eskimiş bilgileri göstermek | Yanlış rakam yanlış karara götürür |
| "Aynı kalırsa", "%30 artarsa" gibi seçenekleri karşılaştırmak | Yönetici sonuçları yan yana görebilmeli |
| Gerekçesi ve kaynağıyla tek bir öneri sunmak | Yönetici öneriyi kontrol edebilmeli |
| Bilmediğini açıkça söylemek | Eksik bir bilgi kararı değiştirebilir |

| Üstlenmemeli | Neden? |
|---|---|
| Bütçeyi onaylamak, reklamlarda değişiklik yapmak | Sorumluluk insanda; %10'u aşan değişikliği CEO onaylıyor |
| Nakit ve kârlılık kurallarını esnetmek | İstisnaya yönetim karar vermeli |
| Eksik rakamı uydurmak | Rakam veriden gelmeli, yoksa "bilinmiyor" denmeli |
| Şüpheyi kesin bilgi gibi sunmak | Örneğin Hızlı Form'un etkisi güçlü bir şüphe, kanıtlanmış değil |
| Kişiye yetkisi olmayan veriyi göstermek | Finans verileri ve yönetim notları herkese açık değil |

---

## 2. Sistem tasarımı

```mermaid
flowchart TD
  Y[Yöneticinin sorusu] --> O[Orchestrator]
  O -- paralel sorar --> U[Pazarlama, satış, operasyon, ürün, teknoloji, finans uzmanları]
  U -- SQL --> V[(Şirket ve finans veritabanları)]
  U -- okur --> R[Departman raporları]
  O -- okur --> S[Strateji ve toplantı notları]
  U -- bulgu, yorum, eksikler --> O
  O --> C[Gerekçeli öneri, grafikler ve kaynaklar]
  C --> K[Kararı yönetici verir]
```

### 2.1 Tasarım soruları

**Bilgiye erişim: Sistem doğru veriyi nasıl bulacak?**

Her uzman kendi tablolarının açıklamasını görüyor, soruya göre SQL yazıyor, hesabı veritabanı yapıyor. Strateji ve toplantı notu gibi kısa belgeleri bütün olarak okuyor. RAG kullanmadım, çünkü veri büyük ölçüde tablolardan oluşuyor ve bütün belgeler tek bir model çağrısına sığıyor.

**Roller: Departmanların uzmanlıkları nasıl temsil edilecek?**

Her departmanın kendi verisi ve talimatı olan bir uzman agent'ı var. Orchestrator sorunun hangi departmanları ilgilendirdiğine karar verip yalnızca onlara soruyor. Her uzmana yalnızca kendi tablolarını tanıttım: alakasız bilgi kafasını karıştırmıyor, her çağrı daha küçük bir context'le daha hızlı ve ucuz çalışıyor.

Finans verisini ayrı bir tabloya değil, ayrı bir veritabanına koydum. SQL'i agent'lar yazdığı için, aynı veritabanındaki bir tabloyu başka bir uzman da sorgulayabilirdi. Ayrı veritabanına ise yalnızca finans uzmanı bağlanabiliyor. Kullanıcının finans yetkisi yoksa bu uzman hiç çalışmıyor.

**İletişim ve hafıza: Bilgi nasıl aktarılacak, ne hatırlanacak?**

Uzmanlar birbirleriyle konuşmuyor; bulgularını, yorumlarını ve eksiklerini orchestrator'a veriyor. Departmanlar arası karşılaştırmayı ve son cevabı orchestrator yapıyor. Böylece her agent tek bir işe odaklanıyor ve kimin ne söylediği izlenebiliyor. Sistem açık sohbetin son beş soru ve cevabını hatırlıyor. Kalıcı hafıza eklemedim, çünkü eski bilgi yeni kararı yanıltabilir: kasa sınırı Eylül'de 4, Kasım'da 5 milyon TL.

**Karar: Farklı görüşlerden tek bir öneriye nasıl ulaşılacak?**

Orchestrator görüşleri oylamıyor; şirketin yazılı kurallarıyla (katkı en az %10, kasa güvenlik sınırının üstünde) ve ekibin kapasitesiyle sınıyor. Tek bir öneri yazıyor; en güçlü karşı görüşü ve bilinmeyenleri de gösteriyor.

**Güvenlik: Kim hangi veriyi görebilecek, bu nasıl denetlenecek?**

| Kullanıcı | Departman verileri | Finans verileri | Yönetim toplantı notları |
|---|---|---|---|
| Üst yönetim | ✅ | ✅ | ✅ |
| Finans | ✅ | ✅ | ❌ |
| Departman çalışanı | ✅ | ❌ | ❌ |

Yetkiyi prompt değil kod uyguluyor. Rol sunucudan okunuyor, izin verilmeyen veri modele hiç gitmiyor; model görmediği bilgiyi sızdıramaz. Kapalı bir veri soruyu etkiliyorsa sistem bunu cevabın başında söylüyor.

Bordro ayrıntısını (FIN-02) sisteme hiç yüklemedim. Bu karar için gerekmiyor; en güvenli yol, hassas verinin sistemde bulunmaması.

Demoda üç yetki de denenebilsin diye kullanıcı ekrandan seçiliyor. Gerçek kullanımda rol, şirket girişindeki çalışan hesabından gelir.

Denetim üç yerden yapılıyor:

- **Testler:** Her kod değişikliğinde yetki, sahte oturum ve soruya gizlenmiş talimat denemeleri otomatik çalışıyor. Testler geçmeden yayın yapılmıyor.
- **Günlük:** Her soru için rol, çalışan uzmanlar, kullanılan araçlar, hata ve maliyet kaydediliyor.
- **Agent izleri:** Hangi agent'ın hangi SQL'i çalıştırdığı ve ne sonuç aldığı yedi gün boyunca adım adım incelenebiliyor (Cloudflare Workers Observability).

**Doğruluk: Sonuçların doğru olup olmadığı nasıl ölçülecek?**

Sistemi 20 Türkçe soruyla test ettim. Rakamları, araç seçimini, yetkiyi ve bilinmeyeni söyleyip söylemediğini kod puanlıyor; beklenen rakamlar veriden ayrıca hesaplanıyor. Test önerinin doğruluğunu puanlamıyor; onu 4.2'deki gibi gerçek sonuçlarla ölçmek gerekiyor. Sonuçlar:

| Koşu | Orchestrator | Uzmanlar | Geçen soru |
|---|---|---|---|
| İlk koşu | Gemini 3.5 Flash-Lite | Gemini 3.5 Flash-Lite | 16 / 20 |
| Talimatlar düzeltildikten sonra | Gemini 3.5 Flash-Lite | Gemini 3.5 Flash-Lite | 19 / 20 |
| **Canlıdaki düzen** | **Gemini Helium** | Gemini 3.5 Flash-Lite | **20 / 20** |

Küçük modelin geçemediği soruda öneri doğruydu, yalnızca satış uzmanına danışılmamıştı. Orchestrator'a daha güçlü bir model koyunca bu eksik görülmedi; sistemin yapısı değişmedi.

**İnsan onayı: Hangi noktada karar insana bırakılacak?**

Sistem gerekçeli öneriyi ve kaynaklarını sunduğu yerde duruyor, kararı yönetici veriyor. Hiçbir veriyi değiştirmediği için ayrı bir onay adımı yok. İleride işlem yapan araçlar eklenirse her önemli işlem insan onayından geçmeli.

### 2.2 Model ve teknoloji tercihleri

| Tercih | Neden? |
|---|---|
| **Çok agent'lı yapı** | Soru birden fazla departmanı ilgilendiriyor. Her uzman kendi verisiyle ayrı görüş veriyor, çelişkiler görünür oluyor |
| **Gemini** | Fiyatına göre performansı iyi. Canlı demo ücretli katmanda çalışıyor; geliştirme ve testler için ücretsiz katman yetti |
| **Orchestrator'da Gemini Helium** | En zor iş onda: soruyu bölmek, görüşleri karşılaştırmak ve öneriyi yazmak. Bütçeyi bu yüzden buraya ayırdım |
| **Uzmanlarda Gemini 3.5 Flash-Lite** | Her uzman dar bir işe odaklanıyor, daha ucuz bir model yetiyor. İncelediğim canlı %30 cevabı yaklaşık 0,11 dolar tuttu; aynı kullanım tamamen Helium'la yaklaşık 0,20 dolar olurdu |
| **Vercel AI SDK** | Agent döngüsü, araç kullanımı ve akışlı cevap hazır geliyor. Hafif, model sağlayıcısını değiştirmek de kolay |
| **TypeScript** | Sunucu ve ekran tek dilde. Hızlı geliştiriliyor, yapay zeka kütüphanelerinin desteği iyi |
| **Cloudflare (Workers, D1)** | Hazır hesabımla canlı demoyu hızlıca yayınlayabildim. Veritabanı ve izleme aynı yerde, maliyeti düşük |

Kullandığım bütün teknolojiler ve nedenleri [mimari sayfasında](architecture.md#4-tech-stack).

### 2.3 Elediğim alternatifler

Bunların çoğu kötü olduğu için değil, bu ölçekte gerekmediği için elendi.

| Alternatif | Neden şimdi değil? | Ne zaman seçerdim? |
|---|---|---|
| Tek agent | Daha basit ve ucuz, ama departman görüşleri ve yetki bu kadar net ayrılmıyor | Veri az ve tek departmana aitse |
| RAG ve vector DB | Belgelerin tamamı tek çağrıya sığıyor, arama yalnızca kanıt kaçırabilir | Belgeler bir çağrıya sığmayacak kadar çoğalınca |
| Sabit hesap listesi veya baştan sona sabit akış | Serbest soruda hangi hesabın ve verinin gerekeceği önceden bilinemiyor | Hep aynı raporlar isteniyorsa |
| Yedek yapay zeka modeli (Gemma) | Denemede bazen verilere bakmadan rakam yazdı; Gemini çalışmazsa hazır sorular kural tabanlı cevap alıyor | Araçları güvenilir kullanan ikinci bir model bulununca |
| Birbiriyle serbest konuşan agent'lar | Maliyet artıyor, kimin neyi değiştirdiği zor izleniyor | Uzun ve ucu açık araştırmalarda |
| LangGraph, Mastra | Kısa bir akış için fazla kavram ve paket | Günler süren, durup devam eden süreçlerde |
| Python | Ağır veri analizi yok, ikinci dil kurulumu büyütür | Tahmin veya istatistik modeli eklenirse |
| Postgres, DuckDB | Yaklaşık 3.600 satır için ek yük | Çok kullanıcılı üretimde Postgres, büyük analizde DuckDB |

---

## 3. Çalışan prototip

Yönetici hazır sorulardan birini seçiyor veya kendi sorusunu yazıyor. Agent'ların adımları canlı görünüyor; cevabın altında çalışan sorgular, dönen satırlar ve okunan belgeler açılıyor.

| Beklenti | Prototipte |
|---|---|
| Farklı departmanların verilerini kullanmak | Altı departmanın tabloları ve raporları sorgulanıyor |
| Birden fazla departmanın gözünden bakmak | Her departmanın uzmanı kendi görüşünü veriyor |
| Çelişen bilgileri veya görüşleri göstermek | Cevapta çelişkiler, karşı görüş ve bilinmeyenler yer alıyor; eski veri uyarıyla işaretleniyor |
| Gerekçeli cevap vermek | Tek öneri, nedenleri ve şirket eşikleriyle karşılaştırması |
| Kaynakları belirtmek | Kullanılan her sorgu ve belge cevabın altında |

**Örnek çıktı:** Sistemin %30 sorusuna verdiği cevap ve kullandığı kaynaklar [ayrı sayfada](sample-output.md).

**API anahtarı olmadan da denenebiliyor.** %30 sorusunda aynı uzmanlar ve araçlar önceden yazılmış bir sırayla çalışıyor, rakamlar o anda veriden hesaplanıyor. Diğer dört hazır soru kısa bir cevap ve rapor gösteriyor. Serbest sorular için anahtar gerekiyor.

**Canlı cevap ile anahtarsız cevap neden aynı değil?** Canlı cevap sistemin bağımsız önerisi, anahtarsız cevap ise 1. bölümdeki kendi analizime dayanıyor. İkisi de %30 artışa hayır diyor; benim analizim bir adım ileri gidip Hızlı Form'un yarıya indirilmesini öneriyor.

---

## 4. Eleştirel değerlendirme

### 4.1 Sistem hangi durumlarda yanlış sonuç verebilir?

| Durum | Ne olabilir? | Nasıl fark edilir? |
|---|---|---|
| İlgili uzmana sorulmazsa | Cevap bir departmanın görüşünü atlar. Testte küçük modelde bir kez oldu | Çalışan uzmanlar ve adımlar ekranda görünüyor |
| Model yanlış sorgu yazarsa | Sorgu hata vermeden çalışır ama yanlış sütunu veya dönemi toplar, rakam yanlış çıkar | Her sorgu ve dönen satırlar cevabın altında açılıp kontrol edilebiliyor |
| Veri eski veya eksikse | Sistem yalnızca yüklenen veriyi bilir, sonrasında değişeni göremez | Eskidiği bilinen bilgi uyarıyla işaretleniyor, eksikler "Bilinmeyenler"de yazıyor |
| Lead'ler henüz sonuçlanmadıysa | Kasım sonunda 2.594 kişiyle görüşme sürüyor; Kasım'ın dönüşümü olduğundan düşük görünebilir | Cevap bu kişileri satış saymıyor, belirsiz olarak gösteriyor |
| Aralık, Kasım'dan farklı geçerse | Hesaplar gelirin ve lead maliyetinin aynı kalacağını varsayıyor | Varsayımlar gerçekleşen rakamlarla karşılaştırılmalı |
| İki gelişme aynı anda olduysa | Model aralarında kanıtlanmamış bir neden-sonuç ilişkisi kurabilir | Nedenler olasılık olarak yazılıyor, gerekçe ve kaynak gösteriliyor |
| Rakam eşiğe çok yakınsa | Küçük bir toplama hatası sonucu değiştirebilir: sabit bütçede katkı %9,86, eşik %10 | Ağır hesabı veritabanı yapıyor, sorgular ve işlemler cevapta açılıp kontrol edilebiliyor |

Öneriyi değiştirebileceği için en çok yorum hatasına dikkat edilmeli. Bu yüzden kararı sistem değil, gerekçeyi ve kaynakları gören yönetici veriyor.

### 4.2 Şirkete gerçekten fayda sağladığını nasıl ölçerim?

| Soru | Nasıl ölçerim? |
|---|---|
| Karar hızlandı mı? | Sorunun sorulmasından karara kadar geçen süreyi sistemden önceki süreyle karşılaştırırım |
| Öneri işe yarıyor mu? | Yöneticinin öneriyi kabul ettiği, değiştirdiği ve reddettiği kararları nedeniyle kaydederim |
| Öneri doğru çıktı mı? | Bir ay sonra katkıyı, nakdi ve yanıt süresini cevaptaki beklentiyle karşılaştırırım |

En önemlisi üçüncüsü. Hızlı ama yanlış karar fayda değildir.

### 4.3 Hangi parçaları şimdilik geliştirmezdim?

- **Onay akışı:** Sistem hiçbir şeyi değiştirmiyor, onaylanacak işlem yok.
- **Vector DB:** Belgelerin tamamı zaten okunabiliyor.
- **Kalıcı hafıza:** Eskiyen bilgi yeni kararı yanıltabilir.
- **Genel dashboard:** Yöneticiye cevap yerine yorumlanacak yeni ekranlar bırakır.

### 4.4 90 gün çalışsam önceliklerim ne olurdu?

Hedefim, 90 günün sonunda prototipi her gün kullanılan ve onayla işlem yapabilen bir sisteme dönüştürmek olurdu.

| Dönem | Ne yapardım? | Dönem sonunda ne olur? |
|---|---|---|
| **1. ay: Gerçek veri** | CRM, reklam ve finans sistemlerini canlı bağlamak. Satışı kampanya bazında kaydetmeye başlamak. Şirket girişiyle yetkiyi gerçek çalışan hesabına bağlamak. Daha güçlü modelleri mevcut testlerle karşılaştırıp canlı modeli seçmek | Yönetim, güncel veriyle gerçek kararlarında kullanmaya başlar |
| **2. ay: Departmanlara yayılmak** | Uzmanları departmanların kendi kullanımına açmak. Düzenli raporları ve uyarıları otomatikleştirmek: örneğin ekip doluluğu %90'ı geçince veya nakit sınıra yaklaşınca haber vermek. İK gibi yeni alanlar eklemek | Sistem yalnızca sorulunca cevap vermez, sorunu önceden haber verir |
| **3. ay: İşlem yapmak** | Agent'lara onayla çalışan araçlar vermek: CRM'de arama sırasını düzenlemek, görev açmak, bütçe değişikliği talebi hazırlamak | Öneri, yöneticinin tek onayıyla işe dönüşür |

**Neden bu sıra?** Güncel veri olmadan sistem günlük işte kullanılamaz, kullanılmayan bir sisteme işlem yetkisi vermenin de anlamı olmaz. Ölçüm ayrı bir aşama değil: önerileri ve gerçek sonuçlarını ilk aydan itibaren kaydeder, her ay bunlara göre düzeltme yapardım.

**Uzun vadede** bunu yönetici, analist, geliştirici ve İK dahil bütün çalışanların kullandığı bir şirket asistanına dönüştürürdüm. Her çalışan kendi rolüne uygun araçlara ve yetkilere sahip olur. İşlemlerde insan onayı (human-in-the-loop) riske göre belirlenir: görev açmak gibi küçük ve geri alınabilir işleri agent kendisi yapabilir; bütçe değiştirmek veya müşteriye mesaj göndermek gibi işleri hazırlar, yetkili kişi onaylayınca uygular.

### 4.5 Tamamen farklı bir yöntem önerir miydim?

Yalnızca %30 sorusu sorulacak olsaydı sabit bir hesap tablosu yeterdi: daha ucuz ve her seferinde aynı sonucu verir. Yönetimin soruları değiştiği ve birden fazla departmanı ilgilendirdiği için agent yapısı daha uygun. Düzenli takip edilen birkaç rakam için ise sabit rapor hâlâ daha doğru; ikisi birlikte kullanılabilir.

---

## 5. Notlar

**Varsayımlar:** 1.3 bölümünde.

**Çözümün sınırları**

- Canlıdaki düzen 20 soruluk testi bir kez, eksiksiz geçti. Model her çalışmada biraz farklı davranabildiği için gerçek kullanımda test düzenli tekrarlanmalı.
- Talimatları aynı 20 soruya bakarak düzelttim. Bu yüzden 20 / 20, yeni sorularda aynı başarıyı garanti etmez.
- Veri sabit bir paket: Haziran-Kasım 2026. Yeni veri geldiğinde yeniden yüklenmesi gerekiyor.
- Serbest sorular için API anahtarı gerekiyor. Anahtarsız yalnızca hazır sorular cevaplanıyor.

**Eksik kalanlar ve nasıl tamamlarım?**

| Eksik | Nasıl tamamlarım? |
|---|---|
| Şirket girişi ve gerçek çalışan yetkisi | Rolü şirket hesabından okurum (4.4, 1. ay) |
| Canlı veri bağlantısı | CRM, reklam ve finans sistemlerini bağlarım (4.4, 1. ay) |
| Hiç görülmemiş sorularla test | Yöneticilerin gerçek sorularından ayrı bir test grubu oluşturur, talimatları düzeltirken bu gruba bakmam |

**Geliştirme önerileri:** 4.4 bölümünde.

**Kendi katkım**

Problemin yorumu, sistemin mimarisi, model ve teknoloji seçimleri ve ürün kararları bana ait. Yapay zekayı araştırma, hesaplama ve kodlamada araç olarak kullandım; araştırma sonuçlarını tartışıp kararları kendim verdim.

| Alan | Ne yaptım? |
|---|---|
| **İş problemi** | Asıl sorunun lead sayısı değil satışa dönüşüm olduğunu ortaya koydum. Hızlı Form, ekip yoğunluğu ve kaçan iyi lead'ler arasındaki zinciri kurdum. Bütçeyi artırmak yerine yeniden planlama görüşünü oluşturdum |
| **Agent mimarisi** | Bir orchestrator ve altı departman uzmanından oluşan yapıyı kurguladım. Sabit akış yerine, hangi veriye ve hesaba ihtiyaç olduğuna kendisi karar verip araç kullanan agent'ları seçtim |
| **Veri ve hesaplama** | Her uzmanın yalnızca kendi verisini görmesine, ağır hesabı veritabanının yapmasına ve yorumu agent'ın yazmasına karar verdim |
| **Model ve teknoloji** | Bütün model ve teknoloji seçimlerini araştırıp alternatifleriyle karşılaştırarak yaptım: Gemini modelleri ve zor iş için güçlü, dar işler için ucuz model ayrımı; Vercel AI SDK, TypeScript, Cloudflare (Workers, D1), test ve izleme araçları |
| **Karar ve yetki sınırı** | Sistemin öneri sunup durmasına, kararın yöneticide kalmasına karar verdim |
| **Ürün** | Tek soruya bağlı kalmayan, serbest soru alan, cevabını grafik ve kaynaklarla gösteren ve anahtarsız da denenebilen bir sistem tasarladım |
| **Doğruluk ve izleme** | Gerçek modelle ayrı testler yapılmasını, araç kullanımının ayrıca ölçülmesini ve agent'ların canlıda adım adım izlenmesini istedim |
| **Sadelik** | Prototipe fazla gelen denetim katmanlarını, onay akışını ve zayıf kalan yedek modeli çıkardım |

**Kullandığım araçlar**

- **Geliştirme:** Claude Code. Teknoloji araştırmasını, veri taramasını ve hesapları, kodun ve testlerin yazımını benim yönlendirmemle yaptı; metinleri birlikte yazdık.
- **Sistemin içinde:** Gemini, Vercel AI SDK, TypeScript, Hono, React ve Cloudflare (Workers, D1).
- **Test:** Vitest, DeepEval ve Playwright.
