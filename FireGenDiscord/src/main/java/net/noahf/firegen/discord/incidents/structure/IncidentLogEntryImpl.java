package net.noahf.firegen.discord.incidents.structure;

import com.fasterxml.jackson.databind.annotation.JsonSerialize;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;
import net.noahf.firegen.api.Contributor;
import net.noahf.firegen.api.IdGenerator;
import net.noahf.firegen.api.annotations.IgnoreStringSelector;
import net.noahf.firegen.api.incidents.IncidentLogEntry;
import net.noahf.firegen.discord.users.FireGenUser;
import net.noahf.firegen.discord.utilities.ImmutablePair;
import net.noahf.firegen.discord.web.serializers.IncidentLogEntrySerializer;
import org.jetbrains.annotations.NotNull;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

@NoArgsConstructor(force = true)
@Getter(onMethod_ = {@IgnoreStringSelector})
@JsonSerialize(using = IncidentLogEntrySerializer.class)
public class IncidentLogEntryImpl implements IncidentLogEntry {

    public static IncidentLogEntry of(Contributor<?> user, String entry, EntryType type) {
        return new IncidentLogEntryImpl(LocalDateTime.now(), user, entry, type);
    }

    private static final String NARRATIVE_TIME_FORMAT = "HH:mm";

    private final long id;

    private final LocalDateTime time;

    private final FireGenUser user;

    private String entry;

    @Setter
    private IncidentLogEntry.EntryType type;

    private LocalDateTime customTime;

    IncidentLogEntryImpl(LocalDateTime time, Contributor<?> user, String entry, IncidentLogEntry.EntryType type) {
        if (!(user instanceof FireGenUser fireGenUser)) {
            throw new IllegalArgumentException("Expected user to be of type " + FireGenUser.class + ": " + (user != null ? user.toString() : "<null>"));
        }

        this.id = IdGenerator.create(this, 8);
        this.time = time;
        this.user = fireGenUser;
        this.entry = entry
                .strip()
                .replace("\n", "") // don't allow newLine characters
                .replace("*", "\\*") // remove Discord formatting involving *
                .replace("_", "\\_"); // remove Discord formatting involving _
        if (type.isUserInput()) this.entry = this.entry.toUpperCase();

        this.type = type;
    }

    @IgnoreStringSelector
    public String formatReceiver() {
        DateTimeFormatter formatter = DateTimeFormatter.ofPattern(NARRATIVE_TIME_FORMAT);
        return "`" + this.getCustomTimeOrDefault().format(formatter) + "` " +
                (this.type == EntryType.CRITICAL ? ":rotating_light: **" : "") +
                this.entry.replaceFirst("^<[^>]+>\\s+", "")
                + (this.type == EntryType.CRITICAL ? "** :rotating_light:" : "")
                ;
    }

    @IgnoreStringSelector
    public String formatAdmin(boolean withUser) {
        return "`" + this.time.format(DateTimeFormatter.ofPattern("HH:mm:ss")) + "` `"+ type.name() + "` " + (withUser ? (user.getId() != 0 ? "<@" + user.getId() + "> " : "") : "") + entry;
    }

    @Override
    public int compareTo(@NotNull IncidentLogEntry o) {
        IncidentLogEntryImpl other = (IncidentLogEntryImpl) o;

        LocalDateTime thisTime = this.getCustomTime() != null
                ? this.getCustomTime() : this.getTime();

        LocalDateTime otherTime = other.getCustomTime() != null
                ? other.getCustomTime() : other.getTime();

        return thisTime.compareTo(otherTime);
    }

    public LocalDateTime getCustomTimeOrDefault() {
        if (this.customTime != null) {
            return this.customTime;
        }

        if (!this.entry.startsWith("T") && !this.entry.startsWith("D")) {
            return this.time;
        }

        ImmutablePair<LocalDateTime, String> time = this.extractTime(this.entry);
        this.customTime = time.getFirstElement();
        this.entry = "<" +
                (this.customTime.toLocalDate().isEqual(LocalDate.now()) ? "" :
                        this.customTime.format(DateTimeFormatter.ofPattern("MM/dd/yyyy")) + "@"
                ) +
                this.customTime.format(DateTimeFormatter.ofPattern("HH:mm")) + "> " +
                time.getSecondElement();

        return this.customTime;
    }

    private final Pattern pattern = Pattern.compile(
            "^(?:D(?<month>\\d{2})(?<day>\\d{2})(?<year>\\d{2}))?T(?<hour>\\d{2})(?<minute>\\d{2})\\s*"
    );

    private ImmutablePair<LocalDateTime, String> extractTime(String text) {
        Matcher matcher = pattern.matcher(text);
        if (matcher.find()) {
            int hour = Integer.parseInt(matcher.group("hour"));
            int minute = Integer.parseInt(matcher.group("minute"));

            LocalDateTime time = LocalDate.now().atTime(hour, minute);
            if (matcher.group("month") != null) {
                int month = Integer.parseInt(matcher.group("month"));
                int day = Integer.parseInt(matcher.group("day"));
                int year = 2_000 + Integer.parseInt(matcher.group("year"));
                time = LocalDate.of(year, month, day).atTime(hour, minute);
            }

            text = text.substring(matcher.end()).stripLeading();
            return ImmutablePair.of(time, text);
        }
        return ImmutablePair.of(LocalDateTime.now(), text);
    }

    @Override
    public String toString() {
        return formatAdmin(false).replace("`", "");
    }
}