---
'@cloud-carbon-footprint/app': patch
---

Upgraded the MongoDB driver from 4.x to 7.x (7.10.1), which also fixes GHSA-qmhq-mh7j-xr7c (SRV validation) and GHSA-c5cf-gf4q-92vj (OIDC ENVIRONMENT / ALLOWED_HOSTS). MongoDbCacheManager now uses the promise APIs (the callback APIs were removed in driver 5 and made MongoDB-cached requests hang) and passes MONGODB_CREDENTIALS as `tlsCertificateKeyFile` instead of the removed `sslKey`/`sslCert` options. Driver 7 requires Node.js >= 20.19 and MongoDB server >= 4.4.
