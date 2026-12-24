# LampOff AI — devam notu (14 Ara 2026)

Kaynak: `lampoff-ai-dec-13-...zip` (AI Studio çıktısı) `app/` klasörüne açıldı ve geliştirildi. Bundan sonra `app/` esas alınmalı.

## Yapılanlar
- **iPhone uygulaması (Capacitor 8, `app/ios`)**: bundle `com.gulcebi.lampoffai`, takım `57BWSJ7692`. Kamera/mikrofon izin metinleri eklendi.
- **Ekran sabitleme**: html/body sabit, zoom kapalı, girişler 16px, yalnız içerik alanı kayar. Klavye `@capacitor/keyboard` (resize none) + `src/lib/nativeKeyboard.ts` ile.
- **Gizli giriş**: Ayarlar dişlisine 1 sn aralıklarla 3 basış (`CoverAIChat.tsx`). Çift dokunuşla gizleme kaldırıldı (yanlışlıkla çıkıyordu); üst çubukta kırmızı Çıkış (LogOut) simgesi tek basışta çıkar.
- **Bağlantı döngüsü hatası düzeltildi** (`SecretChatVault.tsx`): effect her çizimde yeniden kuruluyordu; ref'lerle tek bağlantı.
- **Kendi sunucu**: `app/sunucu` → Cloudflare Worker `lampoff-sohbet` + Durable Object `Oda` (SQLite, 7 gün saklama, WebSocket + POST/GET, `/api/chat` Gemini, `/turn`).
  Yayında: **https://lampoff-sohbet.lampoffsohbet.workers.dev** (Melis'in Cloudflare hesabı). lampofflighting.com'a hiçbir şey eklenmeyecek (kullanıcı kararı).
- **İstemci aktarımı** (`src/lib/ntfy.ts`, `src/lib/config.ts`): `VITE_RELAY_URL` (`app/.env.production`) varsa hem kendi sunucuya hem ntfy.sh'e yazar, ikisinden de dinler, zarf id ile tekrarı eler. Böylece eski (ntfy) sürümlerle de haberleşir.
- Arayüzdeki "ntfy.sh" yazıları kaldırıldı; kilit simgesinde bağlantı noktası (yeşil/sarı/kırmızı).
- Google Fonts kaldırıldı, fontlar pakete gömüldü (`@fontsource`), açılıştaki boş ekran gitti. Native'de service worker kapalı.

## 14 Ara: bağlantı incelemesi (buluttan)
- **Worker yerelde test edildi** (`wrangler dev`): sağlık, CORS ön kontrolü (`Origin: capacitor://localhost` ve `ionic://localhost` → `Access-Control-Allow-Origin: *`), POST, geçmiş GET, WebSocket (iki istemci, ping/pong, canlı yayın) hepsi çalışıyor. Canlı adres bulut ağından engelli olduğu için oradan denenemedi; Mac'ten `curl https://lampoff-sohbet.lampoffsohbet.workers.dev/saglik` ile denenmeli.
- **Uygulama uçtan uca test edildi**: üretim derlemesi iki ayrı tarayıcı oturumunda (390 px), ntfy.sh tamamen kapalıyken bile mesaj yalnız kendi sunucu üzerinden karşıya ulaştı. Yani ntfy'ye çift yazma bağlantıyı bozmuyor; biri çalışırsa yeter.
- iOS'ta engel olabilecekler kontrol edildi: CSP yok, ATS sorun değil (yalnız https/wss), WebSocket adresi `wss://…/t/<konu>/ws` doğru, `.env.production` derlemeye giriyor (dist'te adres var). Kanal (crypto.ts/storage.ts) AI Studio sürümüyle birebir aynı, eski sürümle aynı konuya düşer.
- **Eklendi**: Oda Ayarları → **Bağlantı** bölümü: "Kanal kodu" (iki cihazda aynı olmalı; değilse farklı kanaldalar), Ana sunucu ve Yedek yol durumu, "Test et" düğmesi (`/saglik` ve `ntfy.sh/v1/health`). Worker'da `Upgrade` başlığı büyük/küçük harf duyarsız yapıldı (yeniden `wrangler deploy` gerekir).
- **Telefonda bakılacaklar (Mac açılınca)**:
  1. Bu sürümü kur, iki cihazda da Oda Ayarları → Bağlantı → kanal kodlarını karşılaştır. Farklıysa: iki tarafta aynı kanal türü (Otomatik / aynı QR / ECDH eşleşmesi) seçilmeli.
  2. Mobil veride "Ana sunucu: Ulaşılamıyor" çıkarsa operatör `workers.dev`'i engelliyor olabilir; çözüm Worker'a kendi alan adı (lampofflighting.com DEĞİL, ayrı bir alan) bağlamak.
  3. `ios/App/App/capacitor.config.json` içinde `server.url` olmamalı (varsa uygulama Mac'teki geliştirme sunucusuna bağlanır, Mac kapalıyken çalışmaz).
  4. Karşı taraf ne kullanıyor? AI Studio'daki eski web sürümüyse yalnız ntfy.sh'den haberleşir; bizimki ntfy'ye de yazdığı için yine buluşmalı, Yedek yol "Bağlı" olmalı.
  5. **Sesli arama** mobil veride TURN olmadan çoğu zaman bağlanmaz (operatör NAT'ı). Cloudflare TURN anahtarı (`TURN_KEY_ID`, `TURN_KEY_API_TOKEN`) eklenmeli.

## Derleme / kurulum (Mac)
```
cd app
npm install --legacy-peer-deps
npm run build && npx cap sync ios
cd ios/App
xcodebuild -project App.xcodeproj -scheme App -destination 'generic/platform=iOS' -derivedDataPath build DEVELOPMENT_TEAM=57BWSJ7692 -allowProvisioningUpdates build
xcrun devicectl device install app --device 00008101-001121D12280801E build/Build/Products/Debug-iphoneos/App.app
```
Sunucu: `cd app/sunucu && npx wrangler deploy` (wrangler girişi Mac'te Melis hesabıyla yapılı).

## Kalanlar
1. **Son değişiklikler telefona kurulmadı**: 3 basış, Çıkış simgesi, çift yollu aktarım, font düzeltmesi. Yukarıdaki komutlarla kurulmalı.
2. **3 basış simülatörde doğrulanamadı** (araç dokunuşları 1 sn'den yavaş). Tarayıcıda/telefonda elle denenmeli.
3. **Telefondan karşı tarafa bağlanamama** (14 Ara bulut incelemesi, aşağıda ayrıntı). Kod tarafında bağlantıyı bozan bir hata bulunmadı; uçtan uca test geçti. Yeni "Bağlantı" bölümüyle telefonda sebep görülecek. Telefona kurulum Mac açılınca yapılacak.
4. **"Eski adres"**: Kullanıcı uygulamada eski adres gördüğünü söyledi. ntfy yazıları kaldırıldı; başka bir yer kaldıysa bakılmalı.
5. **Mac'e kurulum** (/Applications, Mac Catalyst ya da Electron), **Windows exe** ve **Android APK** (`npx cap add android`) istendi, yapılmadı.
6. **Anahtarlar**: `npx wrangler secret put GEMINI_API_KEY` (AI sohbeti için, kullanıcı alacak). Mobil ağda arama için Cloudflare TURN anahtarı (`TURN_KEY_ID`, `TURN_KEY_API_TOKEN`). Uygulama kapalıyken bildirim için APNs anahtarı. Hiçbiri henüz yok.
7. **Güvenlik notu**: "Otomatik Ortak Kanal" anahtarı koda gömülü, gerçekten gizli değil. QR/ECDH önerilmeli.

## Sürüm 2.5 (14 Ara, dal `claude/lampoff-2.5`)
- **Görüntülü görüşme**: `useSecretVoiceCall.ts` `startCall(true)`; alan taraf "Kabul Et" (görüntülü) ya da "Sesli aç". Kamera aç/kapa, kamera çevir. AI ekranına geçince kamera görüntüsü durdurulur (`holdCamera`).
- **Şifreli dosya aktarımı**: `src/lib/files.ts`. Dosya telefonda rastgele AES-256-GCM anahtarla 512 KB parçalar halinde şifrelenir, Worker'a `PUT /f/<id>/<n>` ile yüklenir; id + anahtar sohbet mesajının içinde (`[[lpfile]]{json}`) gider. Worker'da dosya başına bir Durable Object (`f:<id>`), 7 gün sonra alarm ile silinir, en çok 30 MB. Android'de kaydetme `LampoffNative.saveFile` köprüsüyle İndirilenler'e, iPhone'da paylaşım menüsüyle.
- **Aktarım**: Worker ana, yedekler ntfy.sh + ntfy.envs.net + ntfy.adminforge.de (Melis'in Windows'u ntfy.sh'e ulaşamıyordu). Her yere yazılır, her yerden okunur, zarf id ile tekrar elenir. Birleşik bağlantı durumu yalnız değişince bildirilir (eskiden her birkaç saniyede "çevrimiçi" sinyali gidiyordu).
- **Güvenlik**: koda gömülü "direct" kanal kaldırıldı (varsayılan ECDH eşleşme), elle kanal parolası en az 12 karakter, PBKDF2 600k. Dolayısıyla madde 7 kapandı.
- Gönderilemeyen mesajlar 20 sn'de bir yeniden denenir; karşı taraf alınca "İletildi"; Sil: "Bende temizle" / "Mesajlarımı herkesten sil".
- AI anahtarı yoksa ya da hata dönerse kapak sohbeti çevrimdışı hazır yanıt verir (hata göstermez).
- iPhone: `App.swift` arka planda ekranı örter ve sayfaya `lp-background` gönderir; izin metinleri görüntülü görüşme için güncellendi.
- **Worker yeniden yayınlanmalı** (dosya uçları için): `cd app/sunucu && npx wrangler deploy`.
- Öneri: Gemini anahtarına Google tarafında kota; Cloudflare WAF'ta hız sınırı kuralı (/api/chat, /turn, /t, /f herkese açık).
- Android APK / Windows / Mac (Electron) derlemeleri Claude projesinde `lampoff-app-v2/surum-2.5/`. Android paketi `ai.lampoff.app` (v1 anahtarıyla imzalı).

## iPhone "bağlanamıyorum" incelemesi (14 Ara, 2.6)
- iOS WebView (capacitor://localhost) Worker'a sorunsuz ulaşıyor: simülatörde 2.6 ile "Bağlantı testi" gönderme ve alma çalışıyor (420 ms); curl ile CORS/OPTIONS/POST/GET de tamam. ATS/CSP/CORS sorunu yok.
- Asıl sebep eşleşme: 2.5'ten beri koda gömülü "direct" kanal yok, her cihaz ECDH ile karşı tarafla bir kez eşleşmeli. Eşleşmemiş telefon sunucuya hiç bağlanmaz ve kilit noktası kırmızı yanıyordu, "bağlanamıyor" gibi görünüyordu. Ayrıca telefonda PR 1 (ntfy+direct) sürümü, karşıda 2.6 (yalnız Worker, ECDH) varsa iki taraf hiç buluşamaz: iki tarafta da 2.6 olmalı ve "Eşleş" sekmesinde kodlar karşılıklı taranmalı/yapıştırılmalı.
- Düzeltme: eşleşme yokken nokta gri, etiket "Eşleşme bekleniyor". Worker WebSocket açılış/kapanış ve gönderim hataları `[lampoff]` önekiyle konsola yazılıyor (Xcode/Safari Web Inspector'da görünür).
- Çıkış düğmesi üst çubuktan sol alta taşındı (kullanıcı isteği): sohbet sekmesinde süre seçicinin solunda, alttaki göz düğmesinin hemen üstünde; diğer sekmelerde aynı yerde yüzen düğme. Kapaktaki dişlinin hemen üstüne denk gelir, tek basışla çıkar.
- Bilinen küçük sorun: Eşleş sekmesindeki yapıştırma kutusu klavyenin altında kalıyor (Keyboard resize none). Bakılmalı.

## Mimari (kısa)
- **Kapak**: `CoverAIChat.tsx` sıradan bir AI sohbeti gösterir. İstek `${VITE_RELAY_URL}/api/chat`'e gider; Worker Gemini'yi `GEMINI_API_KEY` ile çağırır (model `GEMINI_MODEL` değişkeni, şu an `gemini-4-hydrogen`).
- **Gizli sohbet**: `SecretChatVault.tsx` (sekme: Sohbet / QR-Kanal `ChannelConnectTab.tsx` / Cihazlar `PlatformGuideTab.tsx`). Şifreleme `src/lib/crypto.ts`: AES-256-GCM. Kanal türleri:
  - `direct`: koda gömülü ortak sır (varsayılan, gizli değil)
  - `aes-qr`: QR ile rastgele konu + anahtar
  - `ecdh`: P-256 ECDH + HKDF (en güvenlisi)
  - `manual`: parola + PBKDF2
  Konu adı (`lo-xxxx`) anahtardan türetilir. Sunucu yalnız `{v,id,iv,ct}` zarfını görür.
- **Aktarım** `src/lib/ntfy.ts`: `publishEncryptedMessage`, `fetchRecentEncryptedMessages`, `subscribeEncryptedStream`. Kendi sunucu için WebSocket `wss://…/t/<konu>/ws?since=<ms>`, yayın `POST /t/<konu>`, geçmiş `GET /t/<konu>?since=<ms>` (JSON satırları `{id,time,message}`). Son görülen zaman localStorage `lampoff_relay_seen_<konu>`.
- **Sesli arama** `src/hooks/useSecretVoiceCall.ts`: WebRTC; sinyal mesajları aynı şifreli kanaldan, ICE listesi `GET /turn` (TURN anahtarı yoksa yalnız STUN).
- **Worker** `app/sunucu/worker.js`: konu başına bir Durable Object (`idFromName(konu)`). Mesajlar SQLite tablosu `m(seq, zid UNIQUE, t, body)` içinde, en çok 2000 mesaj / 7 gün. CORS `*`. Konu adı regex `[A-Za-z0-9_-]{4,64}`.

## Hesaplar ve ortam
- Cloudflare: hesap Melis'in (account id `4c35798acad15358a23f03bd38029e63`), workers.dev alt adı `lampoffsohbet` (kullanıcı onayıyla açıldı). Mac'te `wrangler login` yapılı.
- Apple: geliştirici ekibi `57BWSJ7692`. Kullanıcının telefonu iPhone 12 Pro (UDID `00008101-001121D12280801E`), kablosuz `devicectl` ile kurulur.
- Mac'te test simülatörleri: iPhone 17, 18 Pro Max ve "LampOff 16e" (390 pt, telefonla aynı genişlik, `EBA152C1-8C13-4D62-8237-FB71374D2F5E`).
- Mac diski 14 Ara'da doldu, temizlendi (43 GB boş). Büyük derlemelerden önce `df -h` ile kontrol edin.

## Kullanıcı istekleri ve kararları
- Türkçe konuşulur. Kullanıcı gereksiz onay sorulmasından rahatsız olur.
- lampofflighting.com'a hiçbir şey eklenmeyecek, bu uygulama ayrı kalacak.
- Gizli girişe 3 hızlı basışla girilecek, çıkış üstte tek basışla olacak, fazladan basışlar çıkarmayacak.
- Arayüz telefonda sabit, "native" hissinde olmalı.
- Mac (/Applications), Windows exe ve Android APK istendi.

## 2.10: iPhone kapalıyken bildirim (APNs) ve lamba

- Zarfta açık ipucu `h`: `m` mesaj, `l` lamba, `c` arama. İçerik yine şifreli.
- Worker: `POST /t/<konu>/push {pid, token}` iPhone kaydı; yayında ipucu varsa kayıtlı iPhone'lara
  "Lampoff AI" bildirimi (mesaj: sıradan öneri metni, en çok 45 sn'de bir; lamba: 💡). Gönderen `?p=<pid>` ile atlanır.
  Gizli anahtarlar: `APNS_KEY` (.p8 içeriği), `APNS_KEY_ID`, `APNS_TEAM_ID`; isteğe bağlı `APNS_TOPIC`, `APNS_SANDBOX=1`.
- iOS: AppDelegate izin + registerForRemoteNotifications, token sayfaya `window.lpPushToken` olarak verilir; App.entitlements (aps-environment production).
- Android: ListenService (sürekli WebSocket) + Glow (diğer uygulamaların üzerinde gösterme izni). Android kaynağı repoda değil: proje dosyalarında build-tools/android-kaynak-2.15.zip.

## 2.14: canlı konum ve ekran kaydı koruması

- Konum: ataş yanındaki konum düğmesi. "Şu anki konumu gönder" ya da canlı konum (15 dk / 1 saat / 8 saat). İlk nokta normal şifreli mesaj (`[[lploc]]{...}`, src/lib/location.ts), sonra şifreli `loc` kontrol mesajları (targetId = paylaşım id'si; 20 m hareket ve en az 8 sn arayla ya da dakikada bir). Sadece paylaşan güncelleyebilir. Uygulama yeniden açılınca süresi bitmemiş kendi canlı paylaşımın devam eder. Harita kartı OpenStreetMap karolarını çeker (src/components/LocationCard.tsx).
- Android: ACCESS_FINE/COARSE_LOCATION, WebView geolocation izni, harici linkler (Yol tarifi) ACTION_VIEW ile açılır. iOS: NSLocationWhenInUseUsageDescription. Electron: 'geolocation' izni.
- Ekran kaydı / yansıtma: ekran görüntüsü serbest (Melis isteği). iPhone `UIScreen.isCaptured`, Android 15+ `addScreenRecordingCallback` (DETECT_SCREEN_RECORDING) ve harici ekran (DisplayManager presentation) -> `lp-capture` olayı; App.tsx gizli bölümü kapatır ve kayıt sürerken açtırmaz. Android compileSdk 35. Bilgisayarda algılama yok.
- Sürüm: Android versionCode 17, iOS 2.14 (340).

## 2.15: canlı konum arka planda

- Canlı paylaşımın ilk mesajında rastgele bir paylaşım anahtarı `k` gider (sohbet anahtarıyla şifreli). Sayfa bunu telefona verir (Android `LampoffNative.liveLoc(json)`, iPhone `webkit.messageHandlers.lpLoc`). Sohbet anahtarı hiç dışarı çıkmaz.
- Uygulama öndeyken güncellemeleri sayfa yollar. Arka planda ya da kapalıyken telefon yollar: zarf `{v,id,iv,ct,lk:<paylaşım id>}`, `k` ile AES-GCM. Alıcı `lk` görünce o paylaşımın anahtarıyla çözer, sadece `t:'loc'`, aynı targetId ve aynı gönderen kabul edilir.
- Android: `LocService` (foreground service type location, LocationManager GPS+ağ, bildirim "Rota önerin güncelleniyor…"), paylaşım bitince kendini durdurur. iPhone: App.swift `LiveLocation` (CLLocationManager, UIBackgroundModes location, mavi konum işareti). Uygulamayı yukarı kaydırıp tamamen kapatınca iPhone durdurur.
- Sürüm: Android versionCode 18, iOS 2.15 (350). Swift kodu bu ortamda derlenemedi, Xcode'da ilk derlemede kontrol edilmeli.

## 2.16
- Sağa kaydırarak yanıt (WhatsApp gibi): mesajı sağa çek veya "Yanıtla" düğmesi. Payload `rt:{id,n,x}`, yerelde `replyTo`. Alıntıdaki isim alıcı cihazda mesaj id'sinden çözülür.
- Android (proje repoda değil, build-tools/android-kaynak-2.16.zip): açılışta pil optimizasyonu muafiyeti istenir (en fazla 3 kez), Realme/Oppo arka plan servisini öldürmesin diye. versionCode 20. iOS derleme 360.

## iPhone kurulumu (16 Ara)
- 2.16 (360) telefona kuruldu, ama **push bildirimi olmadan**: Mac'teki Xcode'da 57BWSJ7692 takımının hesabı yok ya da süresi dolmuş ("No Account for Team"), bu yüzden aps-environment içeren profil üretilemiyor. Geçici yol: `xcodebuild ... DEVELOPMENT_TEAM=57BWSJ7692 CODE_SIGN_ENTITLEMENTS=<boş plist> build` (-allowProvisioningUpdates olmadan, wildcard profil). Bildirim için Xcode > Settings > Accounts'ta takım hesabına yeniden girilmeli, sonra normal komutla derlenmeli.
- Dikkat: derleme başarısız olursa `devicectl install` eski `build/` çıktısını kurar; kurmadan önce sürümü kontrol edin.
- 16 Ara (sonra): Xcode'da açık hesap Melis'in takımı **JAFD96KSK7**; 57BWSJ7692 artık yok. Kullanıcı onayıyla eski uygulama silindi (eşleşme sıfırlandı), 2.16 JAFD96KSK7 ile push yetkili (aps-environment development) kuruldu. Bundan sonra derleme: `DEVELOPMENT_TEAM=JAFD96KSK7 -allowProvisioningUpdates`.
- Bildirimin gerçekten gelmesi için Worker'a JAFD96KSK7 takımının APNs anahtarı girilmeli (henüz yok): developer.apple.com → Keys → APNs anahtarı (.p8), sonra `wrangler secret put APNS_KEY` / `APNS_KEY_ID` / `APNS_TEAM_ID` (=JAFD96KSK7) ve geliştirici derlemesi için `APNS_SANDBOX=1`.

## 2.20 iPhone ve APNs (16 Ara, Mac)
- 2.20 (400) Mac'te ilk kez derlendi: 2.18-2.20 Swift kodu (BioAuth, FaceDownWatcher, IconSwitcher) düzeltme gerektirmeden derlendi. İmza takımı JAFD96KSK7 (Xcode'da Melis'in hesabı), aps-environment development. Simülatörde gizli giriş, Oda Ayarları ve simge değiştirme (Hesap Makinesi) çalıştı. Face ID ve ters çevirme gerçek telefonda denenmeli.
- APNs Worker secret'ları girildi (deploy YAPILMADI, worker.js'e dokunulmadı): APNS_KEY (AuthKey_W4348PJ53Q.p8), APNS_KEY_ID=W4348PJ53Q, APNS_TEAM_ID=JAFD96KSK7, APNS_SANDBOX=1 (Xcode'dan kurulan geliştirici derlemesi için; TestFlight/App Store'da silinmeli). Kontrol: sahte token ile `POST /t/<konu>/push` -> `{"ok":true,"apns":true}` (sahte kayıt sonra silindi).
- 16 Ara: 2.21 (410) JAFD96KSK7 ile derlenip telefona kuruldu (bildirim yetkili).
- Bildirim sorunu (16 Ara): (1) iPhone token'ı sunucuya hiç kaydolmuyordu: token sayfa yüklenmeden geliyordu ve kayıt bayrağı hiç süresi dolmuyordu. Düzeltildi: AppDelegate token'ı birkaç kez yeniden verir, native.ts kaydı 6 saatte bir yeniler; telefonda 'push register 200' görüldü. (2) Yüklenen APNs anahtarı W4348PJ53Q **57BWSJ7692** takımına ait (APNs testi: JAFD96KSK7 ile InvalidProviderToken, 57BWSJ7692 ile BadDeviceToken). Uygulama ise JAFD96KSK7 ile imzalı. Ya Melis'in hesabında (JAFD96KSK7) yeni APNs anahtarı oluşturulmalı ya da uygulama 57BWSJ7692 ile imzalanmalı (Xcode'da o hesaba giriş + yeniden kurulum, eşleşme silinir).
- 16 Ara (son): Gökhan Xcode'a kendi hesabıyla girdi. com.gulcebi.lampoffai artık JAFD96KSK7'de kayıtlı olduğu için iPhone derlemesi **57BWSJ7692 + com.gulcebi.lampoffai.app** ile yapılıyor (pbxproj değişmedi, komut satırında): `xcodebuild ... DEVELOPMENT_TEAM=57BWSJ7692 PRODUCT_BUNDLE_IDENTIFIER=com.gulcebi.lampoffai.app -allowProvisioningUpdates build`. Worker secret'ları: APNS_TEAM_ID=57BWSJ7692, APNS_TOPIC=com.gulcebi.lampoffai.app (anahtar W4348PJ53Q bu takımın). Eski uygulama silindi, yenisi kuruldu.

## 2.23: iPhone lamba ışığı (Live Activity) — Mac'te yapılacaklar
Lambaya basılınca, uygulama kapalıyken iPhone'da Dynamic Island / kilit ekranında lamba simgesi OLMAYAN kısa sarı bir ışık çıkar (iOS 17.2+). Sunucu APNs "liveactivity" push-to-start ile başlatır, uygulama arka planda uyanıp 6 sn sonra kapatır, uygulama açılınca da hepsini kapatır.
Kod repoda: `app/ios/App/LampGlow/` (LampGlowWidget.swift + Info.plist), AppDelegate.swift (LampAttributes, LampLive, PushBridge.laToken), App.swift (açılınca LampLive.endAll), App/Info.plist (NSSupportsLiveActivities = YES), native.ts (la anahtarı kayda eklenir). pbxproj'a hedef EKLENMEDİ, Xcode'da eklenmeli:
1. Xcode > File > New > Target > Widget Extension. Ad: `LampGlow`. "Include Live Activity" işaretli, "Include Configuration App Intent" işaretsiz. Embed in Application: App. "Activate scheme" sorusuna Cancel.
2. Xcode'un oluşturduğu şablon .swift dosyalarını sil (LampGlowBundle, LampGlowLiveActivity, LampGlow.swift, AppIntent vs.) ve repodaki `app/ios/App/LampGlow/LampGlowWidget.swift` dosyasını LampGlow hedefine ekle (sadece LampGlow hedefi işaretli). Info.plist'i repodakiyle değiştir (veya NSExtensionPointIdentifier = com.apple.widgetkit-extension olduğundan emin ol). Assets.xcassets kalabilir.
3. LampGlow hedefi: Deployment target iOS 16.2 veya üstü, Team 57BWSJ7692, Bundle ID `com.gulcebi.lampoffai.app.LampGlow`, CURRENT_PROJECT_VERSION/MARKETING_VERSION uygulama ile aynı (430 / 2.23).
4. ÖNEMLİ: Artık komut satırında `PRODUCT_BUNDLE_IDENTIFIER=...` verme (bütün hedeflere uygular, eklenti kimliği bozulur). Bunun yerine App hedefinin Bundle ID'sini pbxproj'da `com.gulcebi.lampoffai.app`, Team'i 57BWSJ7692 yap; `xcodebuild ... DEVELOPMENT_TEAM=57BWSJ7692 -allowProvisioningUpdates build` yeterli. Bu pbxproj değişikliğini commit + push et.
5. App hedefinde Push Notifications capability zaten var; ek capability gerekmez. Derle, telefona kur, uygulamayı bir kez aç (push-to-start anahtarı sunucuya kaydolur: konsolda 'push register 200').
6. Sunucu: worker.js'e `apnsLamba` eklendi (repodaki değişiklik: build-tools/worker-lamba-isigi.patch). CANLI worker repodakinden İLERİDE (Melis'in PC'sindeki kopya), repodan deploy ETME; değişiklik Melis'in PC'sindeki canlı kopyaya uygulanıp oradan deploy edilecek.
Test: Android/Windows'tan lambaya bas, iPhone kilitliyken adada/kilit ekranında sarı ışık birkaç saniye görünmeli. Olmazsa Worker loglarında apnsLamba durum kodu; 400 BadDeviceToken/TopicDisallowed ise APNS_SANDBOX ve APNS_TOPIC'i kontrol et (topic otomatik `.push-type.liveactivity` ekler).
