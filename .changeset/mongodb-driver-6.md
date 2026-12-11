---
'@cloud-carbon-footprint/app': patch
---

Upgraded the MongoDB driver from 4.x to 6.x. MongoDbCacheManager now uses the promise APIs (the callback APIs were removed in driver 5 and made MongoDB-cached requests hang) and passes MONGODB_CREDENTIALS as `tlsCertificateKeyFile` instead of the removed `sslKey`/`sslCert` options.
