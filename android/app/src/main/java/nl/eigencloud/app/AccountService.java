package nl.eigencloud.app;

import android.accounts.AbstractAccountAuthenticator;
import android.accounts.Account;
import android.accounts.AccountAuthenticatorResponse;
import android.accounts.AccountManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.os.IBinder;

/**
 * Het account "Eigen Cloud" onder Instellingen → Accounts, zodat je contacten een eigen plek hebben in de
 * contacten-app. Er staat geen wachtwoord in: inloggen gaat via de app. "Account toevoegen" opent de app.
 */
public final class AccountService extends Service {
    private Authenticator auth;

    @Override public void onCreate() { auth = new Authenticator(this); }
    @Override public IBinder onBind(Intent intent) { return auth.getIBinder(); }

    static final class Authenticator extends AbstractAccountAuthenticator {
        private final Context c;
        Authenticator(Context c) { super(c); this.c = c; }

        @Override public Bundle addAccount(AccountAuthenticatorResponse r, String type, String tokenType, String[] features, Bundle options) {
            Bundle b = new Bundle();
            b.putParcelable(AccountManager.KEY_INTENT, new Intent(c, MainActivity.class));
            return b;
        }
        @Override public Bundle editProperties(AccountAuthenticatorResponse r, String type) { return null; }
        @Override public Bundle confirmCredentials(AccountAuthenticatorResponse r, Account a, Bundle o) { return null; }
        @Override public Bundle getAuthToken(AccountAuthenticatorResponse r, Account a, String t, Bundle o) { return null; }
        @Override public String getAuthTokenLabel(String t) { return null; }
        @Override public Bundle updateCredentials(AccountAuthenticatorResponse r, Account a, String t, Bundle o) { return null; }
        @Override public Bundle hasFeatures(AccountAuthenticatorResponse r, Account a, String[] f) {
            Bundle b = new Bundle(); b.putBoolean(AccountManager.KEY_BOOLEAN_RESULT, false); return b;
        }
    }
}
