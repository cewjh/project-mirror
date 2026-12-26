# Örnek Çıktı

**Soru:** Aralık 2026'da pazarlama bütçesini %30 artırmalı mıyız?
**Soran kullanıcı:** Üst yönetim

Aynı soruya sistemin verdiği iki cevap var. Asıl örnek ilki; ikincisi, API anahtarı olmadan deneyen kişinin gördüğü cevap. Uzun ekranların görüntüleri birleştirildi.

| | 1. Canlı cevap | 2. Anahtarsız cevap |
|---|---|---|
| Kim yazıyor? | Yapay zeka agent'ları | Önceden yazılmış kurallar, yapay zeka yok |
| Öneri | %30 artırmayın; sabit bütçe bile katkı eşiğini kıl payı kaçırıyor | %30 artırmayın, Hızlı Form harcamasını yarıya indirin |
| Neye dayanıyor? | Agent'ların o anda seçtiği sorgu ve belgelere | [Kendi analizimin](case-study.md#11-asıl-karar-nedir) kurallarına ve o anda veriden hesaplanan rakamlara |

## 1. Canlı cevap

26 Aralık 2026'da canlı demodan alındı, yaklaşık 26 saniyede tamamlandı. Orchestrator (ekranda "Koordinatör") altı departman uzmanının hepsine sordu. Daha dar bir soruda yalnızca ilgili uzmanlara soruyor.

### Öneri ve grafikler

<img src="images/live-answer.png" width="680" alt="Canlı cevabın önerisi, nakit eşiği ve üç durumda pazarlama sonrası katkı oranı">

Grafikteki -%5,18, ek bütçe hiç satış getirmezse çıkan sonuç. %10 eşiği için ayda yaklaşık 360 ek satış gerekiyor.

### Gerekçe, karşı görüş ve bilinmeyenler

<img src="images/live-reasoning.png" width="680" alt="Canlı cevabın gerekçesi, karşı görüşü, bilinmeyenleri ve karar sahipleri">

### Kullandığı kaynaklar

14 sorgu ve 5 belge, onları kullanan uzmana göre listeleniyor:

<img src="images/live-sources.png" width="680" alt="Canlı cevabın kaynak listesi">

Her kaynak açılıp incelenebiliyor. Örneğin nakit hesabının dayandığı sorgu ve sonucu:

<img src="images/live-query.png" width="680" alt="Nakit hesabının sorgusu ve dönen satırlar">

### Devam sorusu

Yönetici aynı sohbette kendi sorusunu yazarak devam edebiliyor. Başka bir canlı sohbette sorulan bu soruda sistem, Hızlı Form'u ve geç dönüşü olası nedenler olarak öne çıkardı. [Kendi analizimdeki](case-study.md#11-asıl-karar-nedir) şüpheyle aynı yere vardı ve bunun kanıtlanmadığını da belirtti.

<img src="images/live-follow-up.png" width="680" alt="Niteliksiz lead'lerin nedenini soran devam sorusu ve canlı cevabın başı">

## 2. Anahtarsız cevap

Aynı uzmanlar ve araçlar önceden yazılmış bir sırayla çalışıyor. Böylece projeyi API anahtarı olmadan deneyen kişi de gerekçeli bir cevap görüyor. Uygulamada cevabın devamında hesapların tamamı ve kaynaklar (9 sorgu, 5 belge) yer alıyor.

![Kural tabanlı cevabın önerisi, seçenek tablosu, gerekçesi ve karşı görüşü](images/rule-based-answer.png)
