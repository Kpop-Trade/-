export const GO_CAMPAIGN_PHOTO_MAX = 10;

export function httpsCampaignPhotoUrl(value) {
  const url = String(value || "").trim();
  return /^https:\/\//i.test(url) && url.length <= 2048 ? url : "";
}

export function campaignPhotoPathOk(campaignId, path) {
  const id = String(campaignId || "");
  return typeof path === "string"
    && new RegExp(`^go/${id}/images/[0-9]+_[A-Za-z0-9]+\\.(jpg|jpeg|webp)$`).test(path);
}

export function campaignPhotoEntries(campaign, campaignId) {
  const data = campaign || {};
  const urls = (Array.isArray(data.imageUrls) ? data.imageUrls : [])
    .map(httpsCampaignPhotoUrl)
    .filter(Boolean)
    .slice(0, GO_CAMPAIGN_PHOTO_MAX);
  const cover = httpsCampaignPhotoUrl(data.coverImageUrl);
  const imageUrls = urls.length ? urls : (cover ? [cover] : []);
  const storedPaths = Array.isArray(data.imagePaths) ? data.imagePaths : [];
  return imageUrls.map((url, index) => ({
    url,
    path: campaignPhotoPathOk(campaignId, storedPaths[index]) ? storedPaths[index] : ""
  }));
}

export function campaignPhotoWrite(campaignId, entries) {
  const photos = (entries || [])
    .map((entry) => ({
      url: httpsCampaignPhotoUrl(entry?.url),
      path: campaignPhotoPathOk(campaignId, entry?.path) ? entry.path : ""
    }))
    .filter((entry) => entry.url)
    .slice(0, GO_CAMPAIGN_PHOTO_MAX);
  const imageUrls = photos.map((entry) => entry.url);
  const imagePaths = photos.map((entry) => entry.path);
  return {
    imageUrls,
    coverImageUrl: imageUrls[0] || "",
    imagePaths: imagePaths.length === imageUrls.length && imagePaths.every(Boolean) ? imagePaths : null
  };
}
