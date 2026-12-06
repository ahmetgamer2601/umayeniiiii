package com.umay.gozluk;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(UmayNativePlugin.class);
        super.onCreate(savedInstanceState);
    }
}
