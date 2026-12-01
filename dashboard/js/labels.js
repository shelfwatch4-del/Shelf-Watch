/* labels.js - display labels only. Internal feature, group and table names are unchanged everywhere else.
 * Generated from models/feature_list.json, models/config.json (served groups: base, g3) and src/features.py FEATURE_GROUPS. */
(function (root) {
  "use strict";
  var FEATURES = {
  "lag_1": "Units sold 1 week ago",
  "lag_2": "Units sold 2 weeks ago",
  "lag_3": "Units sold 3 weeks ago",
  "lag_4": "Units sold 4 weeks ago",
  "roll_mean_4": "Average weekly units, last 4 weeks",
  "roll_std_4": "Variability of weekly units, last 4 weeks",
  "roll_mean_8": "Average weekly units, last 8 weeks",
  "roll_std_8": "Variability of weekly units, last 8 weeks",
  "prev_avg_price": "Average price last week",
  "prev_orders": "Number of orders last week",
  "prev_customers": "Number of customers last week",
  "prod_past_mean": "Average weekly units, all past weeks",
  "prod_past_std": "Variability of weekly units, all past weeks",
  "yoy_mean_5w": "Average units, same 5 weeks last year",
  "yoy_seasonal_index": "Same 5 weeks last year vs this product's average week last year",
  "yoy_available": "Last-year data found (1 = yes)",
  "week_of_year": "Week of the year",
  "month": "Month of the year",
  "order_size_lag1": "Units per order last week",
  "trend_ratio": "Short-term vs longer-term sales trend",
  "price_index": "Last week's price vs recent average price",
  "cv_4": "Relative sales volatility, last 4 weeks",
  "zero_streak": "Consecutive weeks with no sales",
  "uk_bank_holiday_count": "UK bank holidays in the week",
  "trading_days_expected": "Trading days expected in the week",
  "return_rate_4w": "Share of units cancelled, last 4 weeks",
  "export_share_4w": "Share of units sold for export, last 4 weeks",
  "guest_share_4w": "Share of units bought by guests, last 4 weeks",
  "weeks_to_christmas": "Weeks until Christmas",
  "is_christmas_week": "Christmas week (24-26 Dec)"
};
  var GROUPS = {
  "base": {
    "meaning": "Core: recent sales, past orders and time of year",
    "short": "Core",
    "usedByServedModel": true
  },
  "g1": {
    "meaning": "Order shape and trend",
    "short": "Order shape",
    "usedByServedModel": false
  },
  "g2": {
    "meaning": "Holidays and trading days",
    "short": "Holidays",
    "usedByServedModel": false
  },
  "g3": {
    "meaning": "Same period last year",
    "short": "Last year",
    "usedByServedModel": true
  },
  "g4": {
    "meaning": "Returns and customer mix",
    "short": "Returns",
    "usedByServedModel": false
  }
};

  // Features outside the core group (src/features.py FEATURE_GROUPS; is_christmas_week as api/explain_service.py files it).
  var MEMBERS = {
    g1: ["order_size_lag1", "trend_ratio", "price_index", "cv_4", "zero_streak"],
    g2: ["uk_bank_holiday_count", "trading_days_expected", "is_christmas_week"],
    g3: ["yoy_mean_5w", "yoy_seasonal_index", "yoy_available"],
    g4: ["return_rate_4w", "export_share_4w", "guest_share_4w"]
  };
  function featureGroup(name) { return Object.keys(MEMBERS).filter(function (g) { return MEMBERS[g].indexOf(name) >= 0; })[0] || "base"; }

  function feature(name) { return Object.prototype.hasOwnProperty.call(FEATURES, name) ? FEATURES[name] : null; }
  function group(code) { return Object.prototype.hasOwnProperty.call(GROUPS, code) ? GROUPS[code] : null; }
  function groupShort(code) { var g = group(code); return g && g.short ? g.short : null; }
  // Display labels for feature-set names used by the ablation table.
  var SETS = { all_groups: "All groups", all_groups_no_calendar: "All groups, without month and week of year" };
  function setName(name) { return Object.prototype.hasOwnProperty.call(SETS, name) ? SETS[name] : null; }
  function groupMeaning(code) { var g = group(code); return g ? g.meaning : null; }

  // Plain-English label with the internal name as small grey text and as a tooltip. Falls back to the bare internal name.
  function featureNode(name) {
    var label = feature(name), s = document.createElement("span");
    s.className = "lbl";
    if (!label) { s.textContent = name; return s; }
    s.title = name;
    s.appendChild(document.createTextNode(label));
    var small = document.createElement("small");
    small.className = "lbl-id";
    small.textContent = name;
    s.appendChild(small);
    return s;
  }

  root.ShelfLabels = { FEATURES: FEATURES, GROUPS: GROUPS, feature: feature, featureGroup: featureGroup, group: group, groupMeaning: groupMeaning, groupShort: groupShort, setName: setName, featureNode: featureNode };
})(typeof window !== "undefined" ? window : this);
