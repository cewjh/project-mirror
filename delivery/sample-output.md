# Örnek Çıktı

**Soru:** Aralık 2026'da pazarlama bütçesini %30 artırmalı mıyız?
**Soran kullanıcı:** Üst yönetim

Aynı soruya sistemin verdiği iki cevap var. Asıl örnek ilki; ikincisi, API anahtarı olmadan deneyen kişinin gördüğü cevap. Uzun ekranların görüntüleri birleştirildi.

| | 1. Canlı cevap | 2. Anahtarsız cevap |
|---|---|---|
| Kim yazıyor? | Yapay zeka agent'ları | Önceden yazılmış kurallar, yapay zeka yok |
| Öneri | %30 artırmayın, bütçeyi en fazla sabit tutun | %30 artırmayın, Hızlı Form harcamasını yarıya indirin |
| Neye dayanıyor? | Agent'ların o anda seçtiği sorgu ve belgelere | [Kendi analizimin](case-study.md#11-asıl-karar-nedir) kurallarına ve o anda veriden hesaplanan rakamlara |

## 1. Canlı cevap

26 Aralık 2026'da canlı demodan alındı, yaklaşık 25 saniyede tamamlandı. Orchestrator (ekranda "Koordinatör") satış, pazarlama, finans ve operasyon uzmanlarına sordu.

### Öneri ve grafikler

![Canlı cevabın önerisi, katkı eşiği, nakit grafiği ve çelişen satış rakamları](images/live-answer.png)

### Gerekçe, karşı görüş ve bilinmeyenler

![Canlı cevabın gerekçesi, karşı görüşü, bilinmeyenleri ve karar sahipleri](images/live-reasoning.png)

### Kullandığı kaynaklar

11 sorgu ve 4 belge, onları kullanan uzmana göre listeleniyor:

![Canlı cevabın kaynak listesi](images/live-sources.png)

Her kaynak açılıp incelenebiliyor. Örneğin nakit hesabının dayandığı sorgu ve sonucu:

![Nakit hesabının sorgusu ve dönen satırlar](images/live-query.png)

## 2. Anahtarsız cevap

Aynı uzmanlar ve araçlar önceden yazılmış bir sırayla çalışıyor. Böylece projeyi API anahtarı olmadan deneyen kişi de gerekçeli bir cevap görüyor. Sayfanın devamında hesapların tamamı ve kaynaklar (9 sorgu, 5 belge) yer alıyor.

![Kural tabanlı cevabın önerisi, seçenek tablosu, gerekçesi ve karşı görüşü](images/rule-based-answer.png)
