
package net.noahf.firegen.api.style;

import lombok.AllArgsConstructor;
import lombok.Getter;

@Getter
@AllArgsConstructor
public enum StatusColor {
    DEFAULT("\u001B[39m", "\u001B[0m"),

    BLACK("\u001B[30m", "\u001B[30m"),
    RED("\u001B[31m", "\u001B[31m"),
    GREEN("\u001B[32m", "\u001B[32m"),
    YELLOW("\u001B[33m", "\u001B[33m"),
    BLUE("\u001B[34m", "\u001B[34m"),
    MAGENTA("\u001B[35m", "\u001B[35m"),
    CYAN("\u001B[36m", "\u001B[36m"),
    WHITE("\u001B[37m", "\u001B[37m"),

    BRIGHT_BLACK("\u001B[90m", "\u001B[90m"),
    BRIGHT_RED("\u001B[91m", "\u001B[91m"),
    BRIGHT_GREEN("\u001B[92m", "\u001B[92m"),
    BRIGHT_YELLOW("\u001B[93m", "\u001B[93m"),
    BRIGHT_BLUE("\u001B[94m", "\u001B[94m"),
    BRIGHT_MAGENTA("\u001B[95m", "\u001B[95m"),
    BRIGHT_CYAN("\u001B[96m", "\u001B[96m"),
    BRIGHT_WHITE("\u001B[97m", "\u001B[97m"),

    GRAY("\u001B[38;5;245m", "\u001B[90m"),
    DARK_GRAY("\u001B[38;5;240m", "\u001B[90m"),

    ORANGE("\u001B[38;5;208m", "\u001B[33m"),
    DARK_ORANGE("\u001B[38;5;166m", "\u001B[33m"),
    LIGHT_ORANGE("\u001B[38;5;214m", "\u001B[93m"),

    PINK("\u001B[38;5;213m", "\u001B[35m"),
    LIGHT_PINK("\u001B[38;5;218m", "\u001B[95m"),
    HOT_PINK("\u001B[38;5;198m", "\u001B[95m"),

    PURPLE("\u001B[38;5;129m", "\u001B[35m"),
    DARK_PURPLE("\u001B[38;5;54m", "\u001B[35m"),
    LIGHT_PURPLE("\u001B[38;5;183m", "\u001B[95m"),

    LIME("\u001B[38;5;118m", "\u001B[92m"),
    DARK_GREEN("\u001B[38;5;22m", "\u001B[32m"),
    LIGHT_GREEN("\u001B[38;5;120m", "\u001B[92m"),

    TEAL("\u001B[38;5;37m", "\u001B[36m"),
    DARK_CYAN("\u001B[38;5;30m", "\u001B[36m"),
    LIGHT_CYAN("\u001B[38;5;159m", "\u001B[96m"),

    NAVY("\u001B[38;5;17m", "\u001B[34m"),
    DARK_BLUE("\u001B[38;5;18m", "\u001B[34m"),
    LIGHT_BLUE("\u001B[38;5;117m", "\u001B[94m"),
    SKY_BLUE("\u001B[38;5;117m", "\u001B[94m"),

    GOLD("\u001B[38;5;220m", "\u001B[93m"),
    LIGHT_YELLOW("\u001B[38;5;229m", "\u001B[93m"),

    BROWN("\u001B[38;5;130m", "\u001B[33m"),
    DARK_BROWN("\u001B[38;5;94m", "\u001B[33m"),
    LIGHT_BROWN("\u001B[38;5;180m", "\u001B[93m");

    private final String code;
    private final String fallbackCode;

    public String wrap(String text) {
        return code + text + "\u001B[0m";
    }

    public String wrapFallback(String text) {
        return fallbackCode + text + "\u001B[0m";
    }
}
