package app.gazecore.preview;

import android.app.*;
import android.content.*;
import android.content.pm.ServiceInfo;
import android.graphics.*;
import android.os.*;
import android.provider.Settings;
import android.view.*;
import org.json.JSONArray;

public final class BubbleService extends Service {
    static final String STOPPED = "app.gazecore.preview.STOPPED";
    private static final String CHANNEL = "tracking";
    private static BubbleService running;
    private WindowManager manager;
    private Ring ring;
    private final BroadcastReceiver lock = new BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) { stopSelf(); }
    };
    @Override public IBinder onBind(Intent i) { return null; }
    @Override public void onCreate() {
        super.onCreate();
        registerReceiver(lock, new IntentFilter(Intent.ACTION_SCREEN_OFF));
        manager = getSystemService(WindowManager.class);
        getSystemService(NotificationManager.class).createNotificationChannel(
            new NotificationChannel(CHANNEL, "Webcam tracking", NotificationManager.IMPORTANCE_LOW));
    }
    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null || "stop".equals(intent.getAction()) || !Settings.canDrawOverlays(this)) {
            stopSelf();
            return START_NOT_STICKY;
        }
        PendingIntent stop = PendingIntent.getService(this, 0,
            new Intent(this, BubbleService.class).setAction("stop"), PendingIntent.FLAG_IMMUTABLE);
        Notification n = new Notification.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_menu_camera).setContentTitle("GazeCore is tracking")
            .setContentText("Tap to stop camera and overlay").setContentIntent(stop)
            .setOngoing(true).build();
        try {
            startForeground(startId, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA);
            if (ring == null) {
                WindowManager.LayoutParams params = new WindowManager.LayoutParams(
                    -1, -1, WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
                    WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE,
                    PixelFormat.TRANSLUCENT);
                params.alpha = 0.75f;
                Ring next = new Ring(this);
                manager.addView(next, params);
                ring = next;
                running = this;
            }
        } catch (RuntimeException e) { stopSelf(); }
        return START_NOT_STICKY;
    }
    @Override public void onDestroy() {
        unregisterReceiver(lock);
        if (ring != null) manager.removeView(ring);
        running = null;
        sendBroadcast(new Intent(STOPPED).setPackage(getPackageName()));
        super.onDestroy();
    }
    static void showSample(JSONArray point) {
        if (running != null) running.ring.move(point);
    }
    private static final class Ring extends View {
        private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private float x,y,tx,ty;
        private long last;
        private final Runnable expire = () -> {last=0; invalidate();};
        Ring(Context context) {super(context);}
        void move(JSONArray point) {
            removeCallbacks(expire);
            double nx=point==null?-1:point.optDouble(0), ny=point==null?-1:point.optDouble(1);
            if (!(nx>=0 && nx<=1 && ny>=0 && ny<=1)) {expire.run();return;}
            tx=(float)nx*getWidth(); ty=(float)ny*getHeight();
            if(last==0 || !android.animation.ValueAnimator.areAnimatorsEnabled()){x=tx;y=ty;}
            last=SystemClock.uptimeMillis();
            postDelayed(expire,350);
            postInvalidateOnAnimation();
        }
        @Override protected void onDraw(Canvas c) {
            if(last==0 || SystemClock.uptimeMillis()-last>350)return;
            float dx=tx-x,dy=ty-y;
            float d=(float)Math.hypot(dx,dy),r=getResources().getDisplayMetrics().density;
            x+=dx*.38f; y+=dy*.38f;
            paint.setColor(0xffffdfba);
            paint.setStyle(Paint.Style.FILL);
            c.drawCircle(x,y,3*r,paint);
            paint.setStrokeWidth(2*r);
            paint.setStyle(Paint.Style.STROKE);
            c.rotate((float)Math.toDegrees(Math.atan2(dy,dx)),x,y);
            c.drawOval(x-27*r-Math.min(12*r,d*.1f), y-27*r,x+27*r+Math.min(12*r,d*.1f),y+27*r,paint);
            if(d>.3f)postInvalidateOnAnimation();
        }
    }
}
