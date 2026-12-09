# TradingAgents — yerel sürüm

Bu sürüm tamamen kendi bilgisayarınızda çalışır. Tauric API anahtarı, Tauric hesabı, oturum senkronizasyonu ve uzaktan güncelleme kontrolü yoktur. Piyasa verisi, anahtar gerektirmeyen açık kaynaklardan doğrudan bu bilgisayardan okunur:

| Veri                                                                                    | Kaynak                                          |
| --------------------------------------------------------------------------------------- | ----------------------------------------------- |
| Fiyatlar, günlük ve gün içi barlar (hisse, vadeli, döviz, kripto, endeks)               | Yahoo Finance                                   |
| Şirket profili, analist tahminleri, bilanço takvimi, haberler, büyük sahipler           | Yahoo Finance                                   |
| Bölünme ve temettüler, piyasa görünümleri, enstrüman arama                              | Yahoo Finance (görünümlerdeki faizler FRED'den) |
| Teknik göstergeler (RSI, MACD, Bollinger, ATR, ADX…)                                    | Yahoo'nun günlük barlarından burada hesaplanır  |
| Finansal tablolar, dosyalar ve bölümleri, içeriden işlemler (Form 4), sektör taramaları | SEC EDGAR                                       |
| Makro seriler (enflasyon, işsizlik, faizler, spreadler…)                                | FRED                                            |
| Döviz referans kurları                                                                  | ECB                                             |
| Tahmin piyasası olasılıkları                                                            | Polymarket                                      |

Model için yine bir sağlayıcı seçersiniz: ChatGPT planı, Anthropic, OpenAI, Gemini, DeepSeek vb. ya da kendi bilgisayarınızda çalışan OpenAI uyumlu bir sunucu (Ollama, LM Studio, llama.cpp…). Yerel bir model seçerseniz hiçbir soru dışarı çıkmaz; yalnızca veri istekleri yukarıdaki açık kaynaklara gider.

## Kurulum

Node.js 22 veya üstü gerekir.

```bash
npm ci
```

```bash
npm run build
```

```bash
npm link
```

Ardından `tradingagents` ile başlatın. Bağlamadan çalıştırmak için: `node dist/cli/main.js`.

İlk açılışta model sağlayıcısı sorulur. Yerel bir model için örneğin:

```bash
TRADINGAGENTS_BASE_URL=http://127.0.0.1:11434/v1 TRADINGAGENTS_MODEL=qwen3 tradingagents
```

## İsteğe bağlı ayarlar

| Değişken         | Ne işe yarar                                                                                                                                                                  |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SEC_USER_AGENT` | SEC EDGAR her istemcinin kendini tanıtmasını ister: `Ad Soyad eposta@ornek.com` biçiminde yazın. Verilmezse genel bir ad gönderilir; EDGAR yoğun saatlerde bunu reddedebilir. |
| `FRED_API_KEY`   | Ücretsiz FRED anahtarı. Yerleşik ~70 serilik listeye ek olarak FRED'in kendi aramasını açar. Seriler anahtarsız da okunur.                                                    |

Diğer ayarlar için [docs/configuration.md](docs/configuration.md), kullanım için [docs/usage.md](docs/usage.md), modeller için [docs/models.md](docs/models.md).

## Orijinalden farklar

Araçların, ajanların, raporların ve komutların hepsi aynıdır. Veriyi Tauric yerine açık kaynaklar sağladığı için birkaç fark vardır:

- `tauric_view` aracı kaldırıldı (yalnızca Tauric'in kendi sentez görünümlerini okuyordu).
- Haberlerde Tauric'in ton (sentiment) ve etki puanları yoktur; konu ve olay türü filtreleri anahtar kelimeyle yapılır.
- Kurumsal sahipler (13F) Yahoo'nun listelediği en büyük sahiplerle sınırlıdır; içeriden işlemler (Form 4) ise doğrudan SEC'ten tam okunur.
- Çeyreklik değerler SEC'in raporlarından okunur; dördüncü çeyrek gibi doğrudan raporlanmayan dönemler yıllık toplamdan önceki dokuz ay çıkarılarak türetilir ve öyle işaretlenir.
- Sektör taramaları SEC'in SIC kodlarını GICS sektörlerine eşleyerek yapılır.
- ABD dışı şirketlerin finansal tabloları ve dosyaları yoktur (SEC yalnızca ABD'de listelenenleri kapsar); fiyatlar ve profiller tüm borsalar için Yahoo'dan gelir.
- `tradingagents sync` ve `tradingagents update` yalnızca bu sürümde kapalı olduklarını söyler. Oturumlar, notlar ve kararlar yalnızca `~/.tauric/tradingagents` dizininde kalır.

Güncellemek için kaynağın yeni hâlini çekip `npm ci && npm run build` komutlarını yeniden çalıştırın.
