// عنوان موقع التطبيق؛ بيتحط وقت البناء من اسم الـ repository
export const SITE_URL = "__SITE_URL__";
export const DOWNLOAD_URL = SITE_URL.startsWith("https://") ? SITE_URL + "app.apk" : "";
