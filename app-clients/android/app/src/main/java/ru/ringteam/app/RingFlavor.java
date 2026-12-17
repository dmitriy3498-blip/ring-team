package ru.ringteam.app;

/**
 * Флейвор сборки. В стабильных сборках BETA = false, в бета-сборках
 * скрипт сборки переписывает константу в true (переменная BETA=1).
 * В бета-версии работает переключатель режима модема в настройках.
 */
final class RingFlavor {
    static final boolean BETA = false;

    private RingFlavor() {
    }
}
