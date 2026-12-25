// CLI Manager: one `bb cli-manager` command for the user's connected apps.
//
// Reviewed lookups run at once. Everything else, such as spending credits,
// contacting people or changing ads, shows the user a card first.
import { searchAtlas } from "./lib/apps/search-atlas";
import { withKey } from "./lib/app-key";
import { createPlugin } from "./lib/plugin";
import { CALLBACK_PATH, CALLBACK_PORT } from "./lib/sign-in";

export default createPlugin([searchAtlas], (app, bbAddress) =>
  app.key
    ? withKey(app.url, app.key)
    : {
        baseUrl: app.url,
        auth: "oauth",
        clientName: "BB CLI Manager",
        oauthRedirectUrl: `${bbAddress}${CALLBACK_PATH}`,
        oauthCallbackListen: `127.0.0.1:${CALLBACK_PORT}`,
      },
);
