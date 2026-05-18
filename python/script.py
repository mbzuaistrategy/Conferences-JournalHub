from google.auth.transport.requests import Request
from google.oauth2.credentials import Credentials
from google_auth_oauthlib.flow import InstalledAppFlow
import json

SCOPES = ['https://www.googleapis.com/auth/gmail.send']

flow = InstalledAppFlow.from_client_secrets_file(
    'credentials.json',
    SCOPES
)

creds = flow.run_local_server(port=0)

print("Refresh Token:", creds.refresh_token)
print("Access Token:", creds.token)

with open('gmail_tokens.json', 'w') as f:
    json.dump({
        'refresh_token': creds.refresh_token,
        'access_token': creds.token
    }, f)