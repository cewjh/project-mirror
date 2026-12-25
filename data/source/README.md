# Project Mirror Veri Paketi
Sürüm: 2.0 | Tüm veriler sentetiktir. Şirket, kişi ve rakamlar kurgusaldır.

## Bağlam
Kurgusal bir eğitim teknolojileri şirketi çevrimiçi eğitim paketleri satıyor.
- Karar tarihi: 2026-11-30
- Karar dönemi ("önümüzdeki ay"): Aralık 2026
- Soru: Aralık pazarlama bütçesi %30 artırılmalı mı?

## Dosyalar
| Klasör / dosya | İçerik | Kaynak kimliği |
|---|---|---|
| pazarlama/marketing.csv | Aylık kanal özeti ve platform atıfları | MKT |
| pazarlama/ads_daily.csv | Günlük kampanya performansı | ADS |
| satis/sales.csv | Aylık CRM satış sonuçları | SAL |
| satis/sales_daily.csv | Günlük lead ve satış | SLD |
| satis/pipeline_monthly.csv | Açık, kazanılan ve kaybedilen lead | PIP |
| satis/lost_reasons.csv | Kayıp nedenleri | LST |
| satis/call_notes.csv | Örnek görüşme notları | CAL |
| finans/finance.json | Nakit, taahhüt, marj, bordro ayrıntısı | FIN |
| finans/cash_ledger.csv | Hesap hareketleri ve bakiye | LED |
| operasyon/operations.md | Kapasite, SLA, kadro | OPS |
| operasyon/operations_daily.csv | Günlük yük, bekleyen lead, yanıt süresi | OPD |
| urun/product.csv | Aylık yeni müşteri kullanımı, iade, destek | PRD |
| urun/product_daily.csv | Aynı ölçümlerin günlük hali | PRX |
| teknoloji/technology.md | Olaylar, ölçüm, altyapı, yol haritası | TEC |
| teknoloji/system_daily.csv | Sistem sağlığı ve aktarım gecikmesi | SYS |
| yonetim/strategy.md | Öncelikler, eşikler, karar sahipleri | STR |
| yonetim/meeting_notes.md | Yönetim notları | MTG |

## Erişim
| Klasör | Kimler görebilir? |
|---|---|
| pazarlama, satis, operasyon, urun, teknoloji | Tüm departmanlar |
| finans | Finans ve üst yönetim; `payroll_detail` (FIN-02) `FINANCE_EXEC_ONLY` |
| yonetim/strategy.md | Tüm departmanlar |
| yonetim/meeting_notes.md | Yönetim ekibi |

Dönem: Haziran–Kasım 2026 (altı tamamlanmış ay). Para birimi TRY. Kodlama UTF-8. `_pct` alanları yüzde puandır (60 = %60).

## Nereden başlamalı?
Aylık dosyalar özettir. `_daily`, `cash_ledger`, `pipeline_monthly`, `lost_reasons` ve `call_notes` dosyaları aynı dönemin ayrıntısıdır ve özetlerle uyumludur. Tüm satırları tek tek okumak gerekmez.

## Kolon sözlüğü
- `source_id`, `record_date`: satır kimliği ve kayıt tarihi
- `impressions`, `clicks`: reklam gösterimi ve tıklama (ads_daily.csv)
- `spend_try`: ilgili dönemin gerçekleşen reklam harcaması; ads_daily.csv toplamları marketing.csv ile aynıdır
- `leads`: ay içinde gelen lead; iki CSV'de aynı kapsamdadır
- `attributed_sales`: reklam platformunun 30 günlük pencerede atfettiği satış; ölçüm ayarı değişiklikleri technology.md dosyasındadır; aynı satış birden fazla kanalda sayılabilir
- `attributed_revenue_try`: atıflı satışların paket liste fiyatı toplamı (paket fiyatları farklıdır); indirim ve iade düşülmemiştir
- `qualified_leads`: satış ekibinin nitelikli işaretlediği lead
- `sales`: CRM'de ilgili ay içinde kapanan satış; lead önceki aylarda gelmiş olabilir
- `net_revenue_try`: indirim, KDV ve iadeler düşüldükten sonraki gelir
- `refunds_try`: iade tutarı; net gelirden zaten düşülmüştür
- `open_leads_start`, `open_leads_end`: ay başında ve sonunda sonuçlanmamış lead; başlangıç + yeni − satış − kayıp = bitiş
- `lost_leads`: ay içinde kayıp olarak kapatılan lead; önceki aylarda gelmiş olabilir
- `call_notes.csv`: seçilmiş örnek görüşme notları; istatistiksel örneklem değildir
- `daily_capacity`, `contacted_leads`, `waiting_leads_end`: günlük arama kapasitesi, ilk kez aranan lead ve gün sonunda ilk aramayı bekleyen lead
- `leads_within_4h`: o gün gelip 4 saat içinde ilk yanıt alan lead (SLA)
- `avg_lead_sync_delay_min`: formun CRM'e aktarılma süresi, günlük ortalama dakika
- `amount_try`, `balance_after_try`: hesap hareketi ve sonrasındaki banka bakiyesi; tahsilat organik satışları da içerir
- `new_customers`: ay içinde kapanan satışla kazanılan müşteri; sales.csv `sales` ile aynı kapsam
- `activated_7d`: satın almadan sonraki 7 gün içinde en az bir ders tamamlayan yeni müşteri; 30 Kasım itibarıyla sayılmıştır, Kasım'ın son haftasında alanlar için 7 günlük süre henüz dolmamıştır
- `refunded_customers`: ilgili ayın satışlarından iade edilenler
- `support_tickets`: yeni müşterilerin açtığı destek talebi

## Metrik tanımları
- CTR = tıklama / gösterim; CPC = harcama / tıklama
- CPL = harcama / lead
- Dönüşüm = satış / lead (aynı ay)
- CAC = harcama / satış (aynı kapsam)
- Aktivasyon = activated_7d / new_customers
- Pazarlama sonrası katkı = net gelir × katkı marjı − pazarlama harcaması

## Veri kapsamı
- Reklam ve satış dosyalarında yalnızca ücretli kanallar yer alır; organik satış dahil değildir.
- CRM satışları kampanya bazında tutulmaz; yalnızca kanal bazındadır.
- LTV, marjinal CAC, lead geliş ayına göre (kohort) dönüşüm ve kanal bazında tahsilat takvimi yoktur.
- `access_level` alanı, erişim tablosu ve belge başlıklarındaki erişim bilgisi, verinin kimlere açık olduğunu gösterir.
