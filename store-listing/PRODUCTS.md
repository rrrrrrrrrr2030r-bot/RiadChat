# Google Play Products (must match server PLAY_PRODUCTS exactly)
Create these as one-time in-app products in Play Console for package com.riadchat.app:
gold_1m, gold_5m, gold_10m, gold_25m, gold_50m, gold_100m, pkg_knight, pkg_duke, pkg_emperor
Server credits only after verifying the purchase token via Android Publisher API, then consumes it (idempotent by token hash).
