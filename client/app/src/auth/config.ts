// Public Cognito settings. These are not secrets: the app client is a public
// client (no secret) and the pool id is visible in every request anyway.
// Override them with VITE_* variables if you point the app at another pool.
export const cognitoRegion = import.meta.env.VITE_COGNITO_REGION || 'us-east-1'
export const cognitoUserPoolID = import.meta.env.VITE_COGNITO_USER_POOL_ID || 'us-east-1_1e2AcE6o3'
export const cognitoClientID = import.meta.env.VITE_COGNITO_CLIENT_ID || '34d8q8bdcj4mrh2hbnefu3l2kk'

// The account service. It trades a Cognito id token for a Rugo session.
export const apiBaseURL = (
  import.meta.env.VITE_API_URL || 'https://rugo-typefast-production.up.railway.app'
).replace(/\/+$/, '')
