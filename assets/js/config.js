/* PLANVERSE AI — ArcGIS edition: public configuration.
 * agolAppId: the Client ID of an ArcGIS Online "OAuth 2.0 credentials" item
 *            (public, not a secret). Its redirect URLs must include
 *            <your site>/oauth-callback.html . Leave empty to be asked at
 *            publish time (stored only in the visitor's browser).
 * portalUrl: https://www.arcgis.com works for every ArcGIS Online account.
 * NEVER put LLM API keys here — this file is public.
 */
window.PV_CONFIG = {
  agolAppId: '',
  portalUrl: 'https://www.arcgis.com',
};
