package nl.eigencloud.app;

import android.app.Activity;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProviderInfo;
import android.content.Intent;
import android.os.Bundle;

/** Opent bij het neerzetten van een widget, en later via "instellingen" van de widget: mogen de titels op je beginscherm staan? */
public final class WidgetKeuze extends Activity {
    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        int id = getIntent().getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
        Intent antwoord = new Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id);
        setResult(RESULT_CANCELED, antwoord);
        AppWidgetProviderInfo info = AppWidgetManager.getInstance(this).getAppWidgetInfo(id);
        if (info == null || !getPackageName().equals(info.provider.getPackageName())) { finish(); return; }
        boolean agenda = info.provider.getClassName().equals(AgendaWidget.class.getName());
        Widgets.vraag(this, agenda, Widgets.besloten(this, id), besloten -> {
            Widgets.besloten(this, id, besloten);
            setResult(RESULT_OK, antwoord);
            Widgets.teken(this);
            Widgets.ververs(this, 0);
        }, this::finish);
    }
}
