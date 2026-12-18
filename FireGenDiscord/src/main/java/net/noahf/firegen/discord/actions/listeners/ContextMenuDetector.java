package net.noahf.firegen.discord.actions.listeners;

import com.fasterxml.jackson.core.JsonGenerator;
import com.fasterxml.jackson.databind.JsonSerializer;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.module.SimpleModule;
import com.github.ygimenez.method.Pages;
import com.github.ygimenez.model.InteractPage;
import com.github.ygimenez.model.Page;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import net.dv8tion.jda.api.EmbedBuilder;
import net.dv8tion.jda.api.components.actionrow.ActionRow;
import net.dv8tion.jda.api.components.buttons.Button;
import net.dv8tion.jda.api.entities.Message;
import net.dv8tion.jda.api.entities.MessageEmbed;
import net.dv8tion.jda.api.entities.SelfUser;
import net.dv8tion.jda.api.entities.User;
import net.dv8tion.jda.api.events.interaction.command.MessageContextInteractionEvent;
import net.dv8tion.jda.api.events.interaction.component.ButtonInteractionEvent;
import net.dv8tion.jda.api.hooks.ListenerAdapter;
import net.dv8tion.jda.api.interactions.callbacks.IReplyCallback;
import net.noahf.firegen.api.FireGenVariables;
import net.noahf.firegen.api.StringSelectors;
import net.noahf.firegen.api.annotations.IgnoreStringSelector;
import net.noahf.firegen.api.annotations.ToStringListStringSelector;
import net.noahf.firegen.api.incidents.Incident;
import net.noahf.firegen.api.incidents.units.Agency;
import net.noahf.firegen.api.incidents.units.Unit;
import net.noahf.firegen.api.incidents.units.UnitAssignment;
import net.noahf.firegen.discord.Main;
import net.noahf.firegen.discord.bot.DiscordMessages;
import net.noahf.firegen.discord.incidents.messaging.AdminMessageSender;
import net.noahf.firegen.discord.incidents.messaging.ReceiveMessageSender;
import net.noahf.firegen.discord.incidents.structure.IncidentImpl;
import net.noahf.firegen.discord.utilities.ImmutablePair;
import net.noahf.firegen.discord.utilities.Log;
import net.noahf.firegen.discord.web.serializers.IncidentSerializer;
import net.noahf.firegen.discord.web.serializers.SerializerUtils;
import org.apache.commons.lang3.function.TriFunction;
import org.jetbrains.annotations.NotNull;

import java.awt.*;
import java.lang.reflect.Method;
import java.lang.reflect.ParameterizedType;
import java.lang.reflect.Type;
import java.util.*;
import java.util.List;
import java.util.concurrent.TimeUnit;
import java.util.function.Supplier;
import java.util.stream.Collectors;
import java.util.stream.Stream;

public class ContextMenuDetector extends ListenerAdapter {

    public static final Map<String, TriFunction<IReplyCallback, IncidentImpl, FireGenVariables, List<MessageEmbed>>> commands = new LinkedHashMap<>(
            Map.of(
                    "Incident overview (detailed)", ContextMenuDetector::createIncidentOverviewLong,
                    "Incident overview (simple)", ContextMenuDetector::createIncidentDetails,
                    "Incident log", ContextMenuDetector::createIncidentLog,
                    "Incident fields", ContextMenuDetector::createFieldsDisplay
            )
    );

    private static final Map<Long, IncidentImpl> cachedIncidents = new HashMap<>();

    @Override
    public void onMessageContextInteraction(@NotNull MessageContextInteractionEvent event) {
        if (!commands.containsKey(event.getName())) {
            return;
        }

        User user = event.getUser();
        Message target = event.getTarget();
        SelfUser self = Main.bot.jda().getSelfUser();
        if (!target.getAuthor().isBot()
                || !target.getAuthor().equals(self)
        ) {
            DiscordMessages.error(event, "This command only works on messages by " +
                    self.getAsMention()
            );
            return;
        }

        Log.user(user.getName() + " pressed context '" + event.getName() + "' on '" + target.getIdLong() + "' in '" + target.getChannel().getName() + "'");

        IncidentImpl incident = cachedIncidents.computeIfAbsent(target.getIdLong(),
                (l) ->
                Main.incidents.getIncidents().stream()
                        .map(i -> (IncidentImpl) i)
                        .flatMap((i) ->
                                Stream.concat(
                                        Stream.of(new ImmutablePair<>(i, i.getMessagingService().get(ReceiveMessageSender.class))),
                                        Stream.of(new ImmutablePair<>(i, i.getMessagingService().get(AdminMessageSender.class)))
                                )
                        )
                        .filter(p -> p.getSecondElement() != null)
                        .filter(p -> p.getSecondElement().getMessages().contains(target))
                        .map(ImmutablePair::getFirstElement)
                        .findFirst()
                        .orElse(null)
        );

        if (incident == null) {
            DiscordMessages.error(event, "The message you tried to use this command on is not a valid (or recent) incident.");
            return;
        }

        FireGenVariables vars = Main.config.getFireGenVariables();

        List<MessageEmbed> content = commands.get(event.getName()).apply(event, incident, vars);
        if (content == null) {
            return;
        }

        List<String> keys = new ArrayList<>(commands.keySet());
        int index = 0;
        for (int i = 0; i < keys.size(); i++) {
            if (keys.get(i).equalsIgnoreCase(event.getName())) {
                index = i; break;
            }
        }

        event.replyEmbeds(content)
                .setComponents(
                        ActionRow.of(
                                Button.primary("firegenuser-" + event.getUser().getIdLong() + "-refreshdetails-" + incident.getId() + "-" + index, "Refresh")
                        )
                )
                .setEphemeral(true).queue();
    }

    @Override
    public void onButtonInteraction(@NotNull ButtonInteractionEvent event) {
        String id = event.getComponentId();
        User user = event.getUser();

        if (!id.startsWith("firegenuser")
                || !id.split("-")[2].equalsIgnoreCase("refreshdetails")
        ) {
            return;
        }

        Log.user(user.getName() + " pressed button '" + id + "'");

        try {
            long incidentId = Long.parseLong(id.split("-")[3]);
            Incident incident = Main.incidents.getIncidentBy(incidentId);
            List<MessageEmbed> message = List.of(
                    new EmbedBuilder()
                            .setTitle("Couldn't find incident!")
                            .setDescription(
                                    "*Sorry for the inconvenience, but our records cannot match any incident with ID `" + incidentId + "`. Perhaps the incident was removed!*"
                            )
                            .setColor(new Color(255, 104, 104))
                            .build()
            );
            int index = Integer.parseInt(id.split("-")[4]);
            if (incident != null) {
                String key = new ArrayList<>(commands.keySet()).get(index);
                message = commands.get(key).apply(event, (IncidentImpl) incident, Main.config.getFireGenVariables());
            }

            event.editMessageEmbeds(message)
                    .setComponents(
                            ActionRow.of(
                                    Button.secondary("firegenuser-" + event.getUser().getIdLong() + "-refreshdetails-" + incidentId + "-" + index, "Refresh (Wait 5s)").asDisabled()
                            )
                    )
                    .complete().editOriginalComponents(
                            ActionRow.of(
                                    Button.primary("firegenuser-" + event.getUser().getIdLong() + "-refreshdetails-" + incidentId + "-" + index, "Refresh").asEnabled()
                            )
                    ).completeAfter(5, TimeUnit.SECONDS);
            ;
        } catch (Exception exception) {
            DiscordMessages.error(event, "An error occurred processing your button press", exception);
        }
    }

    public static List<MessageEmbed> createIncidentLog(IReplyCallback event, IncidentImpl incident, FireGenVariables vars) {
        return createIncidentLog(event, incident, vars, false);
    }

    public static List<MessageEmbed> createIncidentLog(IReplyCallback event, IncidentImpl incident, FireGenVariables vars, boolean showUsers) {
        event.deferReply(true).queue();

        List<String> entries = incident.getMessagingService().getNarrativeFormatted(incident, true, showUsers);
        Map<String, Integer> pagesStrings = new LinkedHashMap<>();
        int AMOUNT_PER_PAGE = 20;
        for (int i = 0; i < Math.ceil((double) entries.size() / AMOUNT_PER_PAGE); i++) {
            List<String> sublist = entries.subList(i * AMOUNT_PER_PAGE, Math.min((i+1)*AMOUNT_PER_PAGE, entries.size()));
            pagesStrings.put(String.join("\n", sublist), sublist.size());
        }
        List<Page> pages = new ArrayList<>();
        for (int i = 0; i < pagesStrings.size(); i++) {
            String pageString = new ArrayList<>(pagesStrings.keySet()).get(i);
            int amount = pagesStrings.get(pageString);
            EmbedBuilder embed = new EmbedBuilder()
                    .setTitle("Incident Log (" + (amount != entries.size() ? "showing " + amount + " / " + entries.size() : amount) + ")")
                    .setDescription(pageString)
                    .setColor(new Color(0, 50, 100));
            if (pagesStrings.size() > 1) {
                String pageText = "Page " + (i + 1) + " / " + pagesStrings.size();
                embed = embed
                        .setAuthor(pageText);
            }
            pages.add(InteractPage.of(embed.build()));
        }

        event.getHook()
                .editOriginalEmbeds(
                        (MessageEmbed) pages.getFirst().getContent()
                )
                .queue((s) -> {
                    if (pages.size() > 1) {
                        Pages.paginate(s, pages, true, true);
                    }
                });

        return null;
    }

    public static List<MessageEmbed> createFieldsDisplay(IReplyCallback event, IncidentImpl incident, FireGenVariables vars) {
        JsonElement element = SerializerUtils.toJson(incident);
        Map<String, String> fields = put("Incident", element.getAsJsonObject().asMap());

        return List.of(
                new EmbedBuilder()
                        .setTitle("Incident Fields (" + fields.size() + ")")
                        .setDescription(DiscordMessages.truncate(fields.entrySet().stream().map(e -> e.getKey() + " = " + e.getValue()).collect(Collectors.joining("\n")),
                                MessageEmbed.DESCRIPTION_MAX_LENGTH, "..."))
                        .setColor(new Color(59, 92, 166))
                        .build()
        );
    }

    private static Map<String, String> put(String parentPath, Map<String, JsonElement> elements) {
        Map<String, String> returned = new LinkedHashMap<>();
        for (Map.Entry<String, JsonElement> item : elements.entrySet()) {
            String path = parentPath + "." + item.getKey();
            JsonElement value = item.getValue();
            if (value == null || value.isJsonNull()) {
                Log.warn("Skipping: " + path);
                continue;
            }
            if (value.isJsonArray()) {
//                returned.putAll(put(path, value.));
                returned.put(path, "[JsonArray array]");
                continue;
            }
            if (value.isJsonObject()) {
                returned.putAll(put(path, value.getAsJsonObject().asMap()));
                continue;
            }
            returned.put(path, value.getAsString());
        }
        return returned;
    }

//    private static void scan(
//            Object object,
//            String path,
//            Map<String, StringSelectors> results,
//            Set<Object> visited
//    ) {
//        if (object == null || visited.contains(object)) {
//            return;
//        }
//
//        visited.add(object);
//
//        Class<?> clazz = object.getClass();
//
//        if (object instanceof StringSelectors selector) {
//            results.put(path, selector);
//        }
//
//        for (Method method : clazz.getMethods()) {
//
//            if (method.getParameterCount() != 0) {
//                continue;
//            }
//
//            if (method.isAnnotationPresent(IgnoreStringSelector.class)) {
//                continue;
//            }
//
//            Class<?> returnType = method.getReturnType();
//
//            try {
//                if (!method.getName().equalsIgnoreCase("toString") && String.class.isAssignableFrom(returnType)) {
//                    StringSelectors selectors = () -> {
//                        try {
//                            return List.of((String) method.invoke(object));
//                        } catch (NullPointerException nullPointerException) {
//                            return List.of(">> NO VALUE SET <<");
//                        } catch (Exception e) {
//                            if (e.getCause().getClass().equals(NullPointerException.class)) {
//                                return List.of(">> NO VALUE SET // CBNULL <<"); //cbnull=caused by null
//                            }
//
//                            Log.warn("Could not invoke " + method.getName() + ": " + e, e);
//                            return null;
//                        }
//                    };
//                    if (selectors.asStringSelectors() == null) {
//                        continue;
//                    }
//                    results.put(path(path, method.getName()), selectors);
//
//                } else if (List.class.isAssignableFrom(returnType) && isListOf(method, String.class) && !method.getName().equalsIgnoreCase("asStringSelectors")) {
//                    @SuppressWarnings({"unchecked"})
//                    List<String> strings = (List<String>) method.invoke(object);
//
//                    if (strings != null) {
//                        StringSelectors selector = () -> List.of(
//                                String.join("`, `", strings)
//                        );
//                        if (selector.asStringSelectors().isEmpty()) {
//                            selector = () -> List.of(">> EMPTY LIST <<");
//                        }
//                        if (selector.asStringSelectors().size() == 1 && selector.asStringSelectors().getFirst().isBlank()) {
//                            selector = () -> List.of(" ");
//                        }
//                        results.put(path(path, method.getName()), selector);
//                    }
//
//                } else if (List.class.isAssignableFrom(returnType) && method.isAnnotationPresent(ToStringListStringSelector.class)) {
//                    @SuppressWarnings("unchecked")
//                    List<Object> children =
//                            (List<Object>) method.invoke(object);
//                    if (children != null) {
//
//                        List<String> asString = new ArrayList<>(children.stream()
//                                .map(Object::toString)
//                                .toList());
//
//                        results.put(
//                                path + "." + method.getName(),
//                                () -> asString
//                        );
//
//                        for (Object child : children) {
//                            scan(
//                                    child,
//                                    path + "." + child.getClass().getSimpleName(),
//                                    results,
//                                    visited
//                            );
//                        }
//                    }
//
//                } else if (StringSelectors.class.isAssignableFrom(returnType)) {
//                    Object child = method.invoke(object);
//
//                    if (child != null) {
//                        String childPath = path(path, returnType.getSimpleName());
//
//                        scan(child, childPath, results, visited);
//                    }
//
//                }
//            } catch (Exception e) {
//                throw new RuntimeException(
//                        "Could not invoke " + method.getName(),
//                        e
//                );
//            }
//        }
//    }
//
//    private static boolean isListOf(Method method, Class<?> expectedType) {
//        Type genericReturnType = method.getGenericReturnType();
//        if (!(genericReturnType instanceof ParameterizedType parameterizedType)) {
//            return false;
//        }
//
//        Type[] typeArguments = parameterizedType.getActualTypeArguments();
//        if (typeArguments.length != 1) {
//            return false;
//        }
//
//        return typeArguments[0].equals(expectedType);
//    }

    private static List<MessageEmbed> createIncidentOverviewLong(IReplyCallback event, IncidentImpl incident, FireGenVariables vars) {
        return incident.getMessagingService().get(AdminMessageSender.class).getEmbed(false);
    }

    private static List<MessageEmbed> createIncidentDetails(IReplyCallback event, IncidentImpl incident, FireGenVariables vars) {
        String message =
                incident.getLocation().format("\n", null).toUpperCase() + "\n" +
                "\n**Title** " + f(()->incident.getType().getSelectedName(), ">NEW<") +
                "\n**Time** " + f(()->incident.getTime().formatDateAndTime(vars, " @ ")) +
                "\n**Incident Number** " + f(incident::getFormattedId, "<none assigned>") +
                "\n**Status** " + f(()->incident.getStatus().name(), "UNKNOWN") + " (" + f(()->incident.getPublished().name()) + ")"
                + " with " + f(()->String.valueOf(incident.getContributors().size()), "0") + " contributor(s)" +
                "\n**Units** " + f(() -> incident.getUnitAssignments().stream()
                .sorted()
                .map(UnitAssignment::getUnit)
                .map(Unit::getShorthand)
                .collect(Collectors.joining(" "))) +
                "\n**Agencies** " + f(()->incident.getUnitAssignments().stream().sorted()
                .map(UnitAssignment::getUnit)
                .map(Unit::getAgency)
                .distinct()
                .map(Agency::getFormatted)
                .collect(Collectors.joining(", "))) +
                "\n**Location** " + f(()->incident.getLocation().format()) +
                "\n**Cross-streets** " + f(incident::formatCrossStreets) +
                "\n**Venue** " + f(()->incident.getLocation().getVenue().toString()) +
                "\n**Narrative** " + f(() -> incident.getNarrative().stream()
                .map(e -> "`" + vars.formatTime(e.getTime(), false) + "` "
                        + e.getEntry()
                )
                .collect(Collectors.joining(" ")));
        Color color = switch (incident.getStatus()) {
            case ACTIVE -> new Color(50, 255, 50);
            case STALE -> new Color(39, 56, 39);
            case CLOSED -> new Color(114, 114, 114);
            case PENDING -> new Color(94, 175, 255);
        };
        return List.of(new EmbedBuilder()
                .setTitle(incident.getType().getSelectedName())
                .setDescription(message)
                .setColor(color)
                .build()
        );
    }

    private static String f(Supplier<String> returned) {
        return f(returned, "");
    }

    private static String f(Supplier<String> returned, String def) {
        try {
            return returned.get();
        } catch (Exception exception) {
            return def;
        }
    }

    private static String path(String path, String join) {
        if (join.toLowerCase().startsWith("get")) {
            join = join.substring(3);
        }
        return (path.isEmpty() ? "" : path + ".") + join;
    }
}
