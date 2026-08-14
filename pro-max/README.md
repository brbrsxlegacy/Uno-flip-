# Uno Pro Max

Uno Pro Max, Firebase Realtime Database ile çalışan 2–4 kişilik gerçek zamanlı bir tarayıcı kart oyunudur. Mobil ve masaüstünde çalışır; beş oyun modu, oda kodu, yeniden bağlanma, ev kuralları, tur süresi, ceza zinciri, UNO yakalama, hızlı tepkiler ve çok elli maç sistemi içerir.

**Canlı oyun:** https://brbrsxlegacy.github.io/Uno-flip-/pro-max/

## Özellikler

- 2–4 oyunculu özel odalar
- Klasik Pro, Ölümcül, Flip Dance, Kaos ve Turbo modları
- Moda göre 112–121 kartlık dinamik deste
- Atla, Ters, +2, Renk, +4, +10, ölümcül +100, FLIP ve El Değiştir kartları
- Aynı sayıdan art arda kart atılan isteğe bağlı kombo sistemi
- Çekilen uygun kartı aynı turda oynama veya pas geçme
- İsteğe bağlı +2 / +4 zinciri
- Tek kart veya oynanabilir kart gelene kadar çekme
- 20–60 saniyelik tur süresi ve otomatik hamle
- UNO çağrısı ve 5 saniyelik yakalama penceresi
- 1, 3 veya 5 galibiyetlik maçlar
- Bağlantı kopunca odaya geri dönme
- Üç masa teması, ses, titreşim ve azaltılmış hareket
- Kurulabilir PWA ve GitHub Pages desteği

## Firebase kurulumu

Proje, `pixelroom-ae218` Realtime Database yapılandırmasını kullanır ve oyuncuları otomatik olarak anonim Firebase hesabıyla içeri alır.

1. Firebase Console → Authentication → Sign-in method bölümünde **Anonymous** sağlayıcısını etkinleştir.
2. Realtime Database → Rules bölümüne `database.rules.json` dosyasındaki kuralları yapıştırıp yayınla.

Kurallar yalnızca Firebase ile anonim giriş yapmış istemcilere erişim verir ve oda başına en fazla 4 oyuncuyu doğrular. Tamamen herkese açık rekabetçi bir sürümde hamlelerin ayrıca Cloud Functions gibi güvenilir bir sunucu katmanında doğrulanması önerilir.

## Yerel test

```bash
npm install
npm run dev
```

Ardından `http://localhost:4173` adresini aç.

## Not

Bu proje özgün arayüz ve kart çizimlerine sahip bağımsız bir fan oyunudur; resmî UNO logolarını veya görsel varlıklarını kullanmaz.
