/** Files that usually hold keys or passwords. */
export const secretFile = /(^|\/)(\.env(\.[^/]*)?|[^/]*\.pem|[^/]*\.key|[^/]*\.p12|id_[a-z0-9]+(\.pub)?|\.npmrc|\.netrc|credentials(\.json)?)$/i;
