import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CATALOG_DIMENSIONS,
  CATALOG_METRICS,
  checkCompatibility,
  compatibleMetrics,
  DETAIL_SOURCE_TYPES,
  isKnownDimension,
  isKnownMetric,
  probedDimensions,
  splitDetailValue,
  tabFromBrowseId,
  trafficSourceInfo,
} from "../../src/core/catalog/index.ts";

test("catalog sizes and lookups", () => {
  assert.ok(CATALOG_METRICS.length > 150);
  assert.ok(CATALOG_DIMENSIONS.length > 80);
  assert.ok(isKnownMetric("EXTERNAL_VIEWS") && !isKnownMetric("EXTERNAL_VIEWZ"));
  assert.ok(isKnownDimension("TRAFFIC_SOURCE_DETAIL") && isKnownDimension("DAY"));
  assert.ok(probedDimensions().includes("COUNTRY"));
});

test("compatibility: valid, invalid, unknown", () => {
  assert.equal(checkCompatibility(["DAY"], ["EXTERNAL_VIEWS"]).status, "valid");
  assert.equal(checkCompatibility([], ["EXTERNAL_VIEWS"]).status, "valid");
  assert.equal(checkCompatibility(["TRAFFIC_SOURCE_TYPE"], ["ESTIMATED_UNIQUE_VIEWERS"]).status, "invalid");
  assert.equal(checkCompatibility(["DAY"], []).status, "invalid");
  assert.equal(checkCompatibility(["NOT_A_DIMENSION"], ["EXTERNAL_VIEWS"]).status, "unknown");
  assert.ok(compatibleMetrics(["TRAFFIC_SOURCE_DETAIL"]).includes("VIDEO_THUMBNAIL_IMPRESSIONS_VTR"));
  assert.ok(!compatibleMetrics(["TRAFFIC_SOURCE_TYPE"]).includes("ESTIMATED_UNIQUE_VIEWERS"));
});

test("traffic sources", () => {
  assert.deepEqual(splitDetailValue("YT_SEARCH.how it works. part 2"), {
    sourceType: "YT_SEARCH",
    detail: "how it works. part 2",
  });
  assert.equal(trafficSourceInfo("YT_RELATED").detailKind, "video");
  assert.equal(trafficSourceInfo("YT_RELATED").lookup, "video");
  assert.equal(trafficSourceInfo("SOMETHING_NEW").hasDetails, false);
  assert.ok(DETAIL_SOURCE_TYPES.includes("YT_SEARCH") && !DETAIL_SOURCE_TYPES.includes("NO_LINK_OTHER"));
  assert.equal(tabFromBrowseId("FEanalytics_hub_video_reach"), "reach");
  assert.equal(tabFromBrowseId("FEsomething"), null);
});
