# 住所・駅名でさがす：お金がかかるサービスの調べ（2026年12月8日）

調べただけ。申し込み・契約・カード登録・アプリへの組み込みはしていない。

**2026年12月8日：お金はかけない方針になったので、この調べはここで終わり。** いまは国土地理院の住所検索を「ためし」に使っている（`docs/ideas.md` を見る）。

## 大事な前提

このアプリでは、さがした場所を**そのまま記録として残す**（ずっと保存する）。
そのため「さがした結果を保存してよいか」が、値段と同じくらい大事。

## くらべた表

| サービス | 無料で使える回数 | こえたときの値段 | 日本の住所・駅名 | 使うための準備 | OpenStreetMapの地図と組み合わせ | 記録として残せるか |
| --- | --- | --- | --- | --- | --- | --- |
| Google（Geocoding API） | 1か月 1万回 | 1,000回で 5ドル（多く使うと安くなる） | とても強い | Google の請求先の登録（公式ページでは確かめられず） | **だめ**（Google の地図以外では使えない） | **だめ**（緯度・経度は30日まで） |
| Yahoo! JAPAN（YOLP ジオコーダ） | 1日 5万回（1つのアプリ） | 有料版「YOLP Premier」。値段は公開されていない（問い合わせ） | いちばん強い | Yahoo! JAPAN ID と Client ID。カードはいらない | きまりが見つからない | **だめ**（保存は禁止） |
| Mapbox | 1か月 10万回（保存しない使い方） | 1,000回で 0.75ドル | ふつう | アカウント。カードなしだと1か月1万回まで | はっきりしない（公式ページどうしで言っていることがちがう） | 保存する使い方は、1回目から 1,000回で 5ドル |
| HERE | 1か月 3万回（住所）、5千回（店や駅などの検索） | 住所 1,000回で 0.70ユーロ、店や駅など 1,000回で 2.33ユーロ | 確かめられず | アカウント（カードがいるかは、ページによってちがう） | 重ねて出すのはよい（出どころの表示がいる） | **だめ**（30日まで） |
| Geoapify | 1日 3,000回（1か月 約9万回）。お店に出すアプリでも使える | 有料プランの値段は確かめられず | 駅や建物は出る。番地までは弱い（OpenStreetMap のデータ） | アカウント。カードはいらない | **よい**（OpenStreetMap のデータ） | **よい**（出どころの表示を残す） |
| OpenCage | 試すだけ（1日 2,500回。ふだん使いはだめ） | 1か月 50ドルで 1日 1万回 | 駅や建物は出る。番地までは弱い | アカウント。有料はカードがいる | **よい**（どの地図でもよい） | **よい**（ずっと残してよい） |
| LocationIQ | 1日 5,000回（「LocationIQ で検索」のリンクを出せば、お店に出すアプリでも可） | 1か月 45〜49ドルから（ページによってちがう） | 駅や建物は出る。番地までは弱い | アカウント | よい、とされている（宣伝のページ） | 無料は48時間まで。有料の間はずっと |
| Stadia Maps | お店に出すアプリでは使えない | 1か月 20ドルから（住所検索なら 約5万回分） | 駅や建物は出る。番地までは弱い | アカウント・カード | 確かめられず | 確かめられず |
| Apple（MapKit） | 1日 2万5千回 | 問い合わせ | 強い | Apple の開発者登録（年99ドル。App Store に出すときに、どのみち必要） | 確かめられず | 確かめられず |

## おすすめ：Geoapify

1. 無料（1日3,000回）のまま、お店に出すアプリでも使ってよい。カードの登録もいらない。
2. さがした結果を、ずっと記録として残してよい。今の OpenStreetMap の地図と組み合わせてもよい。
3. 地図の絵も出していて、Leaflet で使える。今の地図（OpenStreetMap）はお店に出すアプリでたくさん使うのに向かないので、あとで地図をかえるときの候補にもなる。

気をつけること：
- OpenStreetMap のデータなので、「〇〇町1-2-3」のような番地までは、出ないことがある。駅・大きな建物・町の名前ではよく出る。
- 「Powered by Geoapify」と、OpenStreetMap などの出どころの表示が必要。
- 1日の回数なので、使う人がふえたら有料プランが必要になる。有料の値段は、申し込む前に公式ページで確かめる。

日本の住所にいちばん強いのは Yahoo! と Google だが、どちらも「記録として残す」使い方がきまりでできないので、このアプリには合わない。

## 調べ方について

このパソコンの環境からは公式ページを直接開けなかったので、検索の道具で公式ページの中身を確かめた。
ページどうしで数字がちがうもの（HERE・LocationIQ・Mapbox）があるので、申し込む前に、もう一度公式ページを見て確かめる。

## 公式ページ

- Google：[値段](https://developers.google.com/maps/billing-and-pricing/pricing)、[2025年3月の変更](https://developers.google.com/maps/billing-and-pricing/march-2025)、[サービスのきまり（6.2・6.3）](https://cloud.google.com/maps-platform/terms/maps-service-terms)、[Geocoding API のきまり](https://developers.google.com/maps/documentation/geocoding/policies)
- Yahoo! JAPAN：[よくある質問](https://developer.yahoo.co.jp/webapi/map/faq.html)、[利用制限](https://developer.yahoo.co.jp/appendix/rate.html)、[規約改訂（保存の禁止）](https://developer.yahoo.co.jp/changelog/2022-08-17-map.html)、[ジオコーダAPI](https://developer.yahoo.co.jp/webapi/map/openlocalplatform/v1/geocoder.html)
- Mapbox：[値段](https://www.mapbox.com/pricing)、[保存する・しない使い方](https://docs.mapbox.com/help/dive-deeper/understand-temporary-vs-permanent-geocoding/)、[Search JS（Mapbox の地図で出すこと）](https://docs.mapbox.com/mapbox-search-js/api/core/geocoding/)
- HERE：[値段](https://www.here.com/get-started/pricing)、[きまり](https://www.here.com/en-gb/terms/here-platform-terms)
- Geoapify：[住所検索（保存について）](https://www.geoapify.com/geocoding-api/)、[逆の検索（ずっと保存してよい）](https://www.geoapify.com/reverse-geocoding-api/)、[値段のくらべ](https://www.geoapify.com/google-maps-api-alternative/)
- OpenCage：[値段](https://opencagedata.com/pricing)、[説明書（保存してよい）](https://opencagedata.com/api)、[よくある質問](https://opencagedata.com/faq)、[Google からの乗りかえ（どの地図でもよい）](https://opencagedata.com/guides/how-to-switch-from-google-maps-geocoding)
- LocationIQ：[値段](https://locationiq.com/pricing)、[きまり](https://locationiq.com/tos)、[お店に出すときの条件](https://help.locationiq.com/support/solutions/articles/36000216093-what-is-limited-commercial-use-)
- Stadia Maps：[値段](https://stadiamaps.com/pricing/)、[住所検索](https://stadiamaps.com/products/geocoding-search/)
- Apple：[開発者フォーラム（回数）](https://developer.apple.com/forums/thread/729746)、[WWDC22](https://developer.apple.com/videos/play/wwdc2022/10006/)
