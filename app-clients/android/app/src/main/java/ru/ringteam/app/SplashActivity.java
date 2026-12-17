package ru.ringteam.app;

import android.animation.Animator;
import android.animation.AnimatorSet;
import android.animation.ObjectAnimator;
import android.animation.ValueAnimator;
import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.HapticFeedbackConstants;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.view.animation.AccelerateDecelerateInterpolator;
import android.view.animation.DecelerateInterpolator;
import android.view.animation.LinearInterpolator;
import android.view.animation.OvershootInterpolator;
import android.widget.TextView;

import java.util.ArrayList;
import java.util.List;

/**
 * Нативный сплэш: мягкое свечение, орбита, логотип и плавный прогресс.
 *
 * Живёт 2.8 секунды, тап по экрану пропускает. После — короткий
 * crossfade в MainActivity, без «пустого» экрана и резких переходов.
 */
public class SplashActivity extends Activity {

    private static final long TOTAL_MS = 2800;
    private static final long EXIT_MS = 220;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final List<Animator> running = new ArrayList<>();
    private View content;
    private boolean launched;

    private final Runnable openApp = this::openMain;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        requestWindowFeature(Window.FEATURE_NO_TITLE);
        setContentView(R.layout.activity_splash);

        getWindow().setStatusBarColor(Color.parseColor("#101116"));
        getWindow().setNavigationBarColor(Color.parseColor("#101116"));
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);

        View root = findViewById(R.id.splash_root);
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            if (root != null) {
                root.setOnApplyWindowInsetsListener((view, insets) -> {
                    android.graphics.Insets bars = insets.getInsets(
                            WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                    view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                    return insets;
                });
                root.requestApplyInsets();
            }
        }
        if (root != null) {
            root.setOnClickListener(v -> {
                v.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY);
                openMain();
            });
        }

        content = findViewById(R.id.splash_content);
        TextView status = findViewById(R.id.splash_status);
        TextView version = findViewById(R.id.splash_version);
        String versionName = versionName();
        if (version != null && !versionName.isEmpty()) {
            version.setText("v" + versionName);
        }

        animateEntrance();
        animateOrbit();
        animatePulse();
        animateProgress();

        stage(status, R.string.splash_initializing, 0);
        stage(status, R.string.splash_loading_keys, 620);
        stage(status, R.string.splash_connecting, 1260);
        stage(status, R.string.splash_checking, 1880);

        handler.postDelayed(openApp, TOTAL_MS);
    }

    private void animateEntrance() {
        if (content != null) {
            content.setAlpha(0f);
            content.setTranslationY(dp(16));
            content.animate()
                    .alpha(1f)
                    .translationY(0f)
                    .setDuration(640)
                    .setStartDelay(70)
                    .setInterpolator(new DecelerateInterpolator())
                    .start();
        }
        View logo = findViewById(R.id.splash_logo);
        if (logo != null) {
            logo.setAlpha(0f);
            logo.setScaleX(0.84f);
            logo.setScaleY(0.84f);
            logo.animate()
                    .alpha(1f)
                    .scaleX(1f)
                    .scaleY(1f)
                    .setDuration(780)
                    .setStartDelay(140)
                    .setInterpolator(new OvershootInterpolator(0.9f))
                    .start();
        }
    }

    private void animatePulse() {
        View pulse = findViewById(R.id.splash_pulse);
        if (pulse == null) return;
        ValueAnimator pulseAnim = ValueAnimator.ofFloat(0f, 1f);
        pulseAnim.setDuration(1650);
        pulseAnim.setRepeatMode(ValueAnimator.REVERSE);
        pulseAnim.setRepeatCount(ValueAnimator.INFINITE);
        pulseAnim.setInterpolator(new AccelerateDecelerateInterpolator());
        pulseAnim.addUpdateListener(anim -> {
            float v = (float) anim.getAnimatedValue();
            float alpha = 0.22f + v * 0.44f; // 0.22 -> 0.66
            float scale = 0.92f + v * 0.18f; // 0.92 -> 1.10
            pulse.setAlpha(alpha);
            pulse.setScaleX(scale);
            pulse.setScaleY(scale);
        });
        pulseAnim.start();
        running.add(pulseAnim);
    }

    private void animateOrbit() {
        View orbit = findViewById(R.id.splash_orbit);
        if (orbit == null) return;
        ObjectAnimator rotation = ObjectAnimator.ofFloat(orbit, View.ROTATION, 0f, 360f);
        rotation.setDuration(8500);
        rotation.setRepeatCount(ValueAnimator.INFINITE);
        rotation.setInterpolator(new LinearInterpolator());
        rotation.start();
        running.add(rotation);
    }

    private void animateProgress() {
        View track = findViewById(R.id.splash_track);
        View fill = findViewById(R.id.splash_progress);
        View shine = findViewById(R.id.splash_shine);
        if (track == null || fill == null) return;

        track.post(() -> {
            int width = track.getWidth();
            if (width <= 0 || launched) return;

            ValueAnimator progress = ValueAnimator.ofFloat(0f, 1f);
            progress.setDuration(TOTAL_MS - 450);
            progress.setInterpolator(new DecelerateInterpolator(1.6f));
            progress.addUpdateListener(anim -> {
                float value = (float) anim.getAnimatedValue();
                ViewGroup.LayoutParams lp = fill.getLayoutParams();
                lp.width = Math.round(width * value);
                fill.setLayoutParams(lp);
            });
            progress.start();
            running.add(progress);

            if (shine != null) {
                shine.setTranslationX(-dp(46));
                ObjectAnimator sweep = ObjectAnimator.ofFloat(
                        shine, View.TRANSLATION_X, -dp(46), width + dp(46));
                sweep.setDuration(1450);
                sweep.setStartDelay(320);
                sweep.setRepeatCount(ValueAnimator.INFINITE);
                sweep.setInterpolator(new LinearInterpolator());
                sweep.start();
                running.add(sweep);
            }
        });
    }

    private void stage(TextView view, int text, long delayMs) {
        if (view == null) return;
        if (delayMs <= 0) {
            view.setText(text);
            view.setAlpha(1f);
            return;
        }
        handler.postDelayed(() -> {
            if (launched) return;
            view.animate().cancel();
            view.animate()
                    .alpha(0f)
                    .setDuration(110)
                    .withEndAction(() -> {
                        if (launched) return;
                        view.setText(text);
                        view.setAlpha(0f);
                        view.animate().alpha(1f).setDuration(190).start();
                    })
                    .start();
        }, delayMs);
    }

    private void openMain() {
        if (launched || isFinishing()) return;
        launched = true;
        handler.removeCallbacksAndMessages(null);
        if (content != null) {
            content.animate()
                    .alpha(0f)
                    .scaleX(1.03f)
                    .scaleY(1.03f)
                    .setDuration(EXIT_MS)
                    .withEndAction(this::launchMain)
                    .start();
        } else {
            launchMain();
        }
    }

    private void launchMain() {
        if (isFinishing()) return;
        Intent intent = new Intent(this, MainActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        startActivity(intent);
        overridePendingTransition(R.anim.app_fade_in, R.anim.splash_fade_out);
        finish();
    }

    private String versionName() {
        try {
            return getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
        } catch (Exception ignored) {
            return "";
        }
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    @Override
    protected void onDestroy() {
        launched = true;
        handler.removeCallbacksAndMessages(null);
        for (Animator animator : running) {
            try {
                animator.cancel();
            } catch (Exception ignored) {
            }
        }
        running.clear();
        super.onDestroy();
    }

    @Override
    public void onBackPressed() {
        // Пока сплэш на экране, «назад» просто закрывает приложение.
        launched = true;
        handler.removeCallbacksAndMessages(null);
        super.onBackPressed();
    }
}
