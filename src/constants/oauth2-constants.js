// Mirrors gamespicnic-api OAuth2Constants — keys used in the authorization-code
// exchange and in provider userinfo payloads.
export const OAuth2Constants = Object.freeze({
  CODE: 'code',
  CLIENT_ID: 'client_id',
  CLIENT_SECRET: 'client_secret',
  REDIRECT_URI: 'redirect_uri',
  GRANT_TYPE: 'grant_type',
  AUTHORIZATION_CODE: 'authorization_code',
  ACCESS_TOKEN: 'access_token',

  // userinfo payload keys
  EMAIL: 'email',
  FIRST_NAME: 'first_name',
  GIVEN_NAME: 'given_name',
  LAST_NAME: 'last_name',
  FAMILY_NAME: 'family_name',
  NAME: 'name',
  PICTURE: 'picture',
  SUB: 'sub',
  ID: 'id',
});
