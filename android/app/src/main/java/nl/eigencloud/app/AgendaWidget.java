package nl.eigencloud.app;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;

/** Je agenda op het beginscherm; het werk zit in {@link Widgets}. Houdt voor beide widgets ook de klok bij. */
public class AgendaWidget extends AppWidgetProvider {
    @Override
    public void onReceive(Context c, Intent i) {
        String wat = i.getAction();
        if (Widgets.KLOK.equals(wat) || Intent.ACTION_TIME_CHANGED.equals(wat) || Intent.ACTION_TIMEZONE_CHANGED.equals(wat)) Widgets.teken(c);
        else if (Widgets.GEZET.equals(wat)) { // neergezet vanuit de app (Widgets.erbij)
            int id = i.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
            if (id == AppWidgetManager.INVALID_APPWIDGET_ID) return;
            Widgets.besloten(c, id, i.getBooleanExtra(Widgets.BESLOTEN, false));
            Widgets.teken(c);
            Widgets.ververs(c, 0);
        } else super.onReceive(c, i);
    }

    @Override
    public void onUpdate(Context c, AppWidgetManager m, int[] ids) {
        Widgets.teken(c);
        Widgets.ververs(c, 0);
    }

    @Override
    public void onAppWidgetOptionsChanged(Context c, AppWidgetManager m, int id, Bundle o) { Widgets.teken(c); }

    @Override
    public void onDeleted(Context c, int[] ids) { Widgets.weg(c, ids); }
}
